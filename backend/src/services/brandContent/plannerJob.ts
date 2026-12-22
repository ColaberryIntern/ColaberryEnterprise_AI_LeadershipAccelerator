/**
 * BrandPlannerWeekly and BrandPlannerDaily (BE3.3, BCE-15, BCE-18), for every brand whose content program
 * is enabled:
 *   - weekly, Friday 3:00 PM Central: creates next Monday-to-Sunday's 14 slots and plans them.
 *   - daily, 5:30 AM Central: plans the slots of this week that are open and still ahead (creating any that
 *     are missing, e.g. a slot the approval queue moved away), and fills, without creating, next week's
 *     open slots once the weekly run has made them.
 * Both attach the mixGuard report to the week and log a `brand_planner_mix_flagged` warning when the plan
 * is outside the caps.
 *
 * FAILURE. Each brand runs on its own: one brand failing is logged with its error class and the next brand
 * still runs. Every write is guarded (plannerStore.ts), so the next run, or a manual re-run, finishes the
 * work with no duplicate. A fill that loses a race to the approval queue is skipped and counted, not retried.
 *
 * WHAT'S WORKING (Release 5, W3). With BRAND_WHATS_WORKING_ENABLED on, each brand's rank is built once per run and both
 * weeks are planned with it (`brand_whats_working_rank`, naming the explore slots). Building it failing is logged as
 * `brand_whats_working_failed` with its error class, and the brand is planned with no rank: today's behavior.
 */
import { randomUUID } from 'crypto';
import { centralDateKey } from '../centralDate';
import { listPrograms, type ProgramView } from './programStore';
import { suggestableIdeaRows } from './ideasInbox';
import { slotGrid, type SlotGridProgram } from './slotGrid';
import { addDays, isoWeekday } from './zonedTime';
import type { PillarCap } from './mixGuard';
import type { IdeaSource } from './ideaStore';
import { planWeek, slotKey, type PlanIdea, type PlanRank } from './planner';
import { buildRank, whatsWorkingEnabled } from './whatsWorkingRank';
import { sequelizePlanStore, type PlanStore } from './plannerStore';

export interface PlannerDeps {
  programs: () => Promise<ProgramView[]>;
  ideas: (brandId: string) => Promise<PlanIdea[]>;
  store: PlanStore;
  now: () => Date;
  /** One id per run, on every log line of that run (CLAUDE.md Observability). */
  correlationId?: () => string;
  /** Release 5 (W3): the brand's rank, or null when the switch is off. Absent: no rank. */
  rank?: (program: ProgramView, today: string) => Promise<PlanRank | null>;
}

const loadIdeas = async (brandId: string): Promise<PlanIdea[]> => (await suggestableIdeaRows(brandId)).map((i) => ({
  id: i.id, source: i.meta.source as IdeaSource, source_ref: i.meta.source_ref, pillar: i.meta.pillar, created_at: i.created_at, six_role: i.meta.six_role ?? null,
}));

/** OFF unless the switch is exactly 'true'. Read on every run, never cached. */
export const defaultRank = async (program: ProgramView, today: string): Promise<PlanRank | null> =>
  (whatsWorkingEnabled() ? buildRank(program.brand_id, (program.fields as unknown as SlotGridProgram).slot_grid.slots, today) : null);

export const defaultPlannerDeps = (): PlannerDeps => ({ programs: listPrograms, ideas: loadIdeas, store: sequelizePlanStore, now: () => new Date(), rank: defaultRank });

export interface WeekReport {
  brand_id: string; week_start: string; created: number; planned: number; needs_media: number; kept: number; race_lost: number;
  open: Array<{ key: string; label: string | null; reason: string }>; mix_ok: boolean; mix_lines: string[];
}

export interface PlannerResult { mode: 'weekly' | 'daily'; today: string; weeks: WeekReport[]; failed: Array<{ brand_id: string; error_class: string }> }

/** The Monday after `today` (a Monday gives the following one). */
export const nextMonday = (today: string): string => addDays(today, 7 - isoWeekday(today));
export const thisMonday = (today: string): string => addDays(today, -isoWeekday(today));

export async function planBrandWeek(
  program: ProgramView, weekStart: string, create: boolean, d: PlannerDeps, cid: string = randomUUID(), rank?: PlanRank,
): Promise<WeekReport> {
  const fields = program.fields as unknown as SlotGridProgram & { pillars: PillarCap[] };
  const grid = slotGrid(fields, weekStart);
  const sources = new Map(grid.map((g) => {
    const spec = fields.slot_grid.slots.find((s) => s.day === g.day && s.slot_key === g.slot_key) as { source?: string } | undefined;
    return [slotKey(g.local_date, g.slot_key), spec?.source ?? null] as const;
  }));
  const dates = [...new Set(grid.map((g) => g.local_date))];
  const existing = await d.store.slots(program.brand_id, dates);
  const report: WeekReport = { brand_id: program.brand_id, week_start: weekStart, created: 0, planned: 0, needs_media: 0, kept: 0, race_lost: 0, open: [], mix_ok: true, mix_lines: [] };
  if (!create && existing.length === 0) return report; // the daily run never starts next week before the weekly run does

  const plan = planWeek({ grid, sources, ideas: await d.ideas(program.brand_id), existing, pillars: fields.pillars, now: d.now(), ...(rank ? { rank } : {}) });
  for (const dec of plan.decisions) {
    if (dec.action === 'keep') { report.kept += 1; continue; }
    if (dec.action === 'past') continue;
    let slotId = dec.existing?.id ?? null;
    if (!slotId) {
      if (!create) continue;
      const g = dec.grid;
      slotId = await d.store.create({
        tenant_id: program.tenant_id, brand_id: program.brand_id, local_date: g.local_date, slot_key: g.slot_key, scheduled_for: g.scheduled_for,
        pillar: g.pillar, format: g.format, fallback_format: g.fallback_format, cta_audience: g.cta_audience, reason: dec.action === 'open' ? dec.reason : null,
      });
      if (!slotId) { report.race_lost += 1; continue; } // another run created it between our read and insert
      report.created += 1;
    }
    if (dec.action === 'open') {
      if (dec.existing) await d.store.setOpenReason(slotId, dec.reason as string);
      report.open.push(plan.open.find((o) => o.key === dec.key) as WeekReport['open'][number]);
      continue;
    }
    const ok = await d.store.fill(program.brand_id, slotId, dec.idea_id as string, { state: dec.state as 'planned' | 'needs_media', format: dec.format, reason: dec.reason });
    if (!ok) { report.race_lost += 1; continue; }
    if (dec.state === 'needs_media') report.needs_media += 1; else report.planned += 1;
  }
  if (existing.length || report.created) await d.store.attachMix(program.brand_id, dates, plan.mix);
  report.mix_ok = plan.mix.ok;
  report.mix_lines = plan.mix.lines;
  if (!plan.mix.ok) log('warn', 'brand_planner_mix_flagged', cid, { brand_id: program.brand_id, week_start: weekStart, problems: plan.mix.problems });
  return report;
}

export async function runBrandPlanner(mode: 'weekly' | 'daily', d: PlannerDeps = defaultPlannerDeps()): Promise<PlannerResult> {
  const started = Date.now();
  const cid = (d.correlationId ?? randomUUID)();
  const today = centralDateKey(d.now().getTime());
  const result: PlannerResult = { mode, today, weeks: [], failed: [] };
  const weeks: Array<[string, boolean]> = mode === 'weekly' ? [[nextMonday(today), true]] : [[thisMonday(today), true], [nextMonday(today), false]];
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) continue;
    const rank = await rankFor(program, today, d, cid);
    try {
      for (const [weekStart, create] of weeks) {
        const report = await planBrandWeek(program, weekStart, create, d, cid, rank);
        result.weeks.push(report);
        log('info', 'brand_planner_week', cid, { mode, ...report, open: report.open.length });
      }
    } catch (err) {
      const errorClass = (err as { error_class?: string; name?: string })?.error_class ?? (err as Error)?.name ?? 'UnknownError';
      result.failed.push({ brand_id: program.brand_id, error_class: errorClass });
      log('error', 'brand_planner_brand_failed', cid, { mode, brand_id: program.brand_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    }
  }
  log(result.failed.length ? 'error' : 'info', 'brand_planner_run', cid, {
    mode, today, weeks: result.weeks.length, failed: result.failed.length, planned: result.weeks.reduce((n, w) => n + w.planned + w.needs_media, 0), duration_ms: Date.now() - started,
  }, result.failed.length ? 'PartialFailure' : undefined);
  return result;
}

/** The brand's rank, or undefined (no rank: today's behavior) when the switch is off or building it fails. */
async function rankFor(program: ProgramView, today: string, d: PlannerDeps, cid: string): Promise<PlanRank | undefined> {
  if (!d.rank) return undefined;
  try {
    const rank = await d.rank(program, today);
    if (rank) log('info', 'brand_whats_working_rank', cid, { brand_id: program.brand_id, today, explore: [...rank.explore] });
    return rank ?? undefined;
  } catch (err) {
    const errorClass = (err as { error_class?: string; name?: string })?.error_class ?? (err as Error)?.name ?? 'UnknownError';
    log('error', 'brand_whats_working_failed', cid, { brand_id: program.brand_id, today, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    return undefined;
  }
}

function log(level: 'info' | 'warn' | 'error', event: string, correlationId: string, context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: correlationId,
    outcome: errorClass ? (errorClass === 'PartialFailure' ? 'partial' : 'failure') : (level === 'warn' ? 'partial' : 'success'),
    ...(errorClass ? { error_class: errorClass } : {}), context,
  });
  if (level === 'info') console.log(line); else console.error(line);
}
