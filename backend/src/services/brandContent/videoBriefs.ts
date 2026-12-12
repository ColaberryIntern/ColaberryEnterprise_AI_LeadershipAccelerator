import { randomUUID } from 'crypto';
import brandProfile from './seedData/brand_profile.json';
import { centralDateKey } from '../centralDate';
import { WorkflowError, type Actor } from '../content/contentWorkflowService';
import { listPrograms, type ProgramView } from './programStore';
import { DEFAULT_AVATAR_RULES, PRODUCER_CAPACITY, parseSeries, planWeekVideos, type VideoSlotIn } from './series';
import { DEFAULT_DISCLOSURE, blockedTopicsIn, buildBrief, scriptHash, type BriefContext } from './videoBriefBuild';
import { slotKeyOf, sqlBriefStore, type BriefStore, type BriefView } from './videoBriefStore';
import { addDays, isoWeekday } from './zonedTime';

/**
 * Weekly video briefs (BE6.1, BCE-39, BCE-41).
 *
 * WHEN: inside the BrandPlannerWeekly tick, Friday 3:00 PM Central, after the planner and the drafter: next week's
 * briefs. The BrandPlannerDaily tick runs it again for this week and next, which only fills briefs that could not be
 * written on Friday (This Week in AI waits for Short C; a slot waits for its idea). Neither run adds a cron.
 *
 * WHAT: for every video slot the week's video plan picks (series.ts: cadence, then the M0 Q3 capacity of 4 Shorts and
 * no long-form), one brief keyed (brand_id, local_date, slot_key). Slots with a date before tomorrow are left alone.
 *
 * IDEMPOTENT: the insert does nothing on a key that exists, so a second run writes nothing and never overwrites a brief
 * Ali edited or approved. The picks are deterministic for a week, so both runs agree on which slots get briefs.
 *
 * SCRIPT APPROVAL: an avatar brief is written 'waiting_on_ali'. approveScript releases it only for the script hash Ali
 * saw and only with no blocked avatar topic in it; editScript clears the approval in the same statement.
 *
 * FAILURE: a brand's error is logged with its class and the next brand still runs; nothing retries inside, the next
 * daily run fills what is missing. Not handled: a Short C edited after its brief was written (the brief keeps the words
 * it was written with; Ali can edit the script).
 */

export interface BriefJobDeps {
  now: () => Date;
  programs: () => Promise<ProgramView[]>;
  store: BriefStore;
  log: (line: string) => void;
  correlationId?: () => string;
}

export interface BriefRunResult {
  brand_id: string;
  weeks: string[];
  written: number;
  existing: number;
  skipped: Array<{ local_date: string; slot_key: string; why: string }>;
  problems: string[];
  error_class?: string;
}

/** Friday's run briefs next week; the daily run this week and next. */
export function briefWeeks(kind: 'weekly' | 'daily', today: string): string[] {
  const monday = addDays(today, -isoWeekday(today));
  return kind === 'weekly' ? [addDays(monday, 7)] : [monday, addDays(monday, 7)];
}

type GridEntry = { day?: string; slot_key?: string; format?: string; source?: string; label?: string; cta?: string };
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** The program's video slots for one week, from its slot grid (format 'video' only; 'text_or_video' is a text slot). */
export function videoSlotsOf(program: Pick<ProgramView, 'fields'>, monday: string): VideoSlotIn[] {
  const grid = (program.fields.slot_grid as { slots?: GridEntry[] } | null)?.slots ?? [];
  return grid
    .filter((g) => g.format === 'video' && typeof g.day === 'string' && DAY_KEYS.includes(g.day) && typeof g.slot_key === 'string')
    .map((g) => ({
      local_date: addDays(monday, DAY_KEYS.indexOf(g.day as string)), slot_key: g.slot_key as string, day: g.day as string,
      source: g.source ?? null, label: g.label ?? null, cta_audience: g.cta ?? null,
    }));
}

const AVATAR = brandProfile.avatar;
export function briefContext(program: Pick<ProgramView, 'fields'>): Omit<BriefContext, 'short_c'> {
  return {
    ctas: (program.fields.ctas as BriefContext['ctas'] | null) ?? {},
    disclosure_line: AVATAR?.disclosure_line || DEFAULT_DISCLOSURE,
    blocked_topics: AVATAR?.blocked_topics ?? [],
  };
}

function line(level: 'info' | 'warn' | 'error', event: string, cid: string, context: Record<string, unknown>, errorClass?: string): string {
  return JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: cid,
    outcome: level === 'error' ? 'failure' : 'success', ...(errorClass ? { error_class: errorClass } : {}), context,
  });
}

async function briefsFor(program: ProgramView, weeks: string[], today: string, d: BriefJobDeps): Promise<BriefRunResult> {
  const res: BriefRunResult = { brand_id: program.brand_id, weeks, written: 0, existing: 0, skipped: [], problems: [] };
  const { series, problems } = parseSeries(program.fields.series);
  res.problems = problems;
  const avatar = { max_share: AVATAR?.max_share_of_weekly_videos ?? DEFAULT_AVATAR_RULES.max_share, min_real_host: AVATAR?.min_real_host_videos_per_week ?? DEFAULT_AVATAR_RULES.min_real_host };
  const base = briefContext(program);
  for (const monday of weeks) {
    const plan = planWeekVideos(videoSlotsOf(program, monday), series, monday, PRODUCER_CAPACITY, avatar);
    for (const drop of plan.drops) res.skipped.push({ local_date: drop.local_date, slot_key: drop.slot_key, why: drop.why });
    const picks = plan.picks.filter((p) => p.local_date > today);
    if (picks.length === 0) continue;
    const sources = await d.store.slotSources(program.brand_id, picks.map((p) => p.local_date));
    const needsShortC = picks.some((p) => p.series.existing_plan);
    const shortC = needsShortC ? await d.store.shortC(monday, addDays(monday, 3)) : null;
    for (const pick of picks) {
      const src = sources.get(slotKeyOf(pick.local_date, pick.slot_key)) ?? { slot_id: null, idea: null, framing: null };
      const built = buildBrief(pick, src, { ...base, short_c: shortC });
      if (!built.brief) { res.skipped.push({ local_date: pick.local_date, slot_key: pick.slot_key, why: built.why }); continue; }
      const id = await d.store.insert(program.tenant_id, program.brand_id, built.brief);
      if (id) res.written += 1; else res.existing += 1;
    }
  }
  return res;
}

export async function runVideoBriefs(kind: 'weekly' | 'daily', d: BriefJobDeps = defaultBriefDeps()): Promise<BriefRunResult[]> {
  const now = d.now();
  const today = centralDateKey(now.getTime());
  const weeks = briefWeeks(kind, today);
  const cid = (d.correlationId ?? randomUUID)();
  const out: BriefRunResult[] = [];
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) continue;
    try {
      const r = await briefsFor(program, weeks, today, d);
      d.log(line(r.problems.length ? 'warn' : 'info', 'brand_video_briefs', cid, { kind, ...r }));
      out.push(r);
    } catch (err: unknown) {
      const errorClass = (err as Error)?.name && (err as Error).name !== 'Error' ? (err as Error).name : 'VideoBriefError';
      d.log(line('error', 'brand_video_briefs_failed', cid, { kind, brand_id: program.brand_id }, errorClass));
      out.push({ brand_id: program.brand_id, weeks, written: 0, existing: 0, skipped: [], problems: [], error_class: errorClass });
    }
  }
  return out;
}

export function defaultBriefDeps(): BriefJobDeps {
  return { now: () => new Date(), programs: listPrograms, store: sqlBriefStore, log: (l) => (l.includes('"level":"error"') ? console.error(l) : console.log(l)) };
}

const notFound = () => new WorkflowError('No such brief for this brand', 404, 'NotFound');

/** Ali approves an avatar script exactly as he saw it (BCE-41). Returns the brief and whether it was already approved. */
export async function approveScript(brandId: string, briefId: string, seenHash: string, actor: Actor, store: BriefStore = sqlBriefStore): Promise<{ brief: BriefView; already: boolean }> {
  const before = await store.get(brandId, briefId);
  if (!before) throw notFound();
  if (before.host !== 'avatar') throw new WorkflowError('Only an avatar brief needs script approval', 409, 'NotAvatar');
  if (before.status === 'ready' && before.script_approved && before.script_hash === seenHash) return { brief: before, already: true };
  if (before.script_hash !== seenHash) throw new WorkflowError('The script changed since you read it. Reload and read it again.', 409, 'StaleScript');
  if (before.blocked_topics.length) {
    throw new WorkflowError(`The avatar never covers ${before.blocked_topics.join(', ')}. Change the script or make it a real-host video.`, 409, 'AvatarBlockedTopic');
  }
  if (before.status !== 'waiting_on_ali') throw new WorkflowError(`This brief is ${before.status}`, 409, 'BriefClosed');
  if (!(await store.approve(brandId, briefId, seenHash, actor.adminId ?? null))) {
    throw new WorkflowError('The brief changed while you approved it. Reload and try again.', 409, 'StaleScript');
  }
  return { brief: (await store.get(brandId, briefId)) as BriefView, already: false };
}

/** Edits a brief's script. An approved avatar script goes back to waiting on Ali (edit after approval invalidates). */
export async function editScript(brandId: string, briefId: string, seenHash: string, script: string, store: BriefStore = sqlBriefStore): Promise<{ brief: BriefView; invalidated: boolean }> {
  const before = await store.get(brandId, briefId);
  if (!before) throw notFound();
  if (before.script_hash !== seenHash) throw new WorkflowError('The script changed since you read it. Reload and read it again.', 409, 'StaleScript');
  if (!['waiting_on_ali', 'ready'].includes(before.status)) throw new WorkflowError(`This brief is ${before.status}`, 409, 'BriefClosed');
  const text = script.replace(/\r\n/g, '\n').trim();
  const next = { script: text, script_hash: scriptHash(text), blocked_topics: before.host === 'avatar' ? blockedTopicsIn(`${before.hook}\n${text}`, AVATAR?.blocked_topics ?? []) : [] };
  if (next.script_hash === before.script_hash) return { brief: before, invalidated: false };
  if (!(await store.edit(brandId, briefId, seenHash, next))) {
    throw new WorkflowError('The brief changed while you edited it. Reload and try again.', 409, 'StaleScript');
  }
  return { brief: (await store.get(brandId, briefId)) as BriefView, invalidated: before.host === 'avatar' && before.script_approved };
}

/** The week's briefs for the tab. */
export async function listBriefs(brandId: string, monday: string, store: BriefStore = sqlBriefStore): Promise<BriefView[]> {
  return store.list(brandId, monday, addDays(monday, 6));
}
