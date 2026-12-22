/**
 * dossierBackfill - fill in a public dossier the first research run could not get (2026-12-22 hardening).
 *
 * Research never waits on the dossier: when the web search times out, returns unreadable JSON or hits the
 * daily cap, research finishes without it and records why on research.dossier_status. Before this, that
 * intake simply never got a dossier. Now the 5-minute sweep tries again:
 *   - 'failed' and 'unreadable' get MAX_DOSSIER_ATTEMPTS more tries in total;
 *   - 'daily_cap' waits without using a try (the cap check costs nothing) and runs once the day frees up;
 *   - 'off' (the kill switch) is never retried.
 * Only research.dossier and research.dossier_status change. The options, the options email and the meeting
 * brief are never redone, so nothing already sent to the client or to Ali can change under them.
 *
 * Idempotent: an intake with a dossier, or with no retryable status, is left alone. One run at a time per
 * intake across processes (researchClaim). A filled dossier is posted on the client's Basecamp list once;
 * if that post fails it is logged and the dossier still shows on the admin page and in SYNAPSE.
 */
import { Op, literal } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import ProjectUnderstandingRecord from '../../models/ProjectUnderstandingRecord';
import { buildDossier, factCount, type DossierOutcome } from './companyDossier';
import { claimResearched, releaseResearch } from './researchClaim';

export const MAX_DOSSIER_ATTEMPTS = 3;
const RETRY: ReadonlyArray<string> = ['failed', 'unreadable', 'daily_cap'];

export interface DossierStatus { reason: string; message: string; attempts: number; at: string }
type Failed = Extract<DossierOutcome, { ok: false }>;

/** What research stores when it has no dossier. The first run counts as attempt 1, except at the daily cap. */
export function dossierStatusOf(reason: Failed['reason'], message: string, priorAttempts: number, now = new Date()): DossierStatus {
  return { reason, message: message.slice(0, 200), attempts: priorAttempts + (reason === 'daily_cap' ? 0 : 1), at: now.toISOString() };
}

/** Pure: should the sweep try this intake's dossier again? */
export function needsBackfill(research: unknown): boolean {
  const r = research as { dossier?: unknown; dossier_status?: Partial<DossierStatus> | null } | null;
  if (!r || r.dossier) return false;
  const s = r.dossier_status;
  return Boolean(s && RETRY.includes(String(s.reason)) && (s.attempts || 0) < MAX_DOSSIER_ATTEMPTS);
}

const log = (event: string, outcome: string, context: Record<string, unknown>) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info',
    service: 'enterprise-intake-research', event, outcome, ...(outcome === 'failure' ? { error_class: 'DossierBackfillError' } : {}), context }));

export type BackfillResult = 'filled' | 'not_needed' | 'busy' | 'missing' | 'failed';

export interface BackfillDeps { usedToday: () => Promise<number>; post: (intake: EnterpriseIntake, dossier: unknown) => Promise<void> }

async function defaultDeps(): Promise<BackfillDeps> {
  const { dossiersInLastDay, dossierHtml } = await import('./companyDossierStore');
  const { intakeBasecampEnabled } = await import('./enterpriseIntakeBasecamp');
  const { bcPost } = await import('../ops/basecampClient');
  const { env } = await import('../../config/env');
  return {
    usedToday: dossiersInLastDay,
    post: async (i, dossier) => {
      if (!intakeBasecampEnabled() || !i.bc_todolist_id || !i.bc_research_posted_at) return; // the first research post carries it when it lands
      await bcPost(`/buckets/${env.enterpriseIntakeBcProjectId}/recordings/${i.bc_todolist_id}/comments.json`, {
        content: `<div><strong>Public research added</strong> (the first research run could not search the web).</div>${dossierHtml(dossier)}`,
      });
    },
  };
}

/** Try one intake's missing dossier once. Never throws. */
export async function backfillDossier(intakeId: string, deps?: BackfillDeps): Promise<BackfillResult> {
  let claimed = false;
  try {
    const i = await EnterpriseIntake.findByPk(intakeId);
    if (!i) return 'missing';
    if (!needsBackfill(i.research)) return 'not_needed';
    claimed = await claimResearched(intakeId);
    if (!claimed) return 'busy';
    const d = deps || (await defaultDeps());
    const { siteFor } = await import('./enterpriseIntakeResearch');
    const record = i.understanding_id ? await ProjectUnderstandingRecord.findByPk(i.understanding_id) : null;
    const items = ((record?.items as Array<{ dimension: string; value: string }>) || []);
    const built = await buildDossier(
      { company: i.company, website: siteFor(i), department: i.department, process: i.process, interview: items.map((x) => `[${x.dimension}] ${x.value}`) },
      { usedToday: d.usedToday },
    );
    const research = (i.research || {}) as Record<string, unknown>;
    const prior = (research.dossier_status as DossierStatus | null)?.attempts || 0;
    if (!built.ok) {
      await i.update({ research: { ...research, dossier_status: dossierStatusOf(built.reason, built.message, prior) } } as Partial<EnterpriseIntake>);
      if (built.reason !== 'daily_cap') log('enterprise_intake_dossier_backfill_failed', 'failure', { intake_id: intakeId, reason: built.reason, attempts: prior + 1 });
      return 'failed';
    }
    await i.update({ research: { ...research, dossier: built.dossier, dossier_status: null } } as Partial<EnterpriseIntake>);
    log('enterprise_intake_dossier_backfilled', 'success', { intake_id: intakeId, facts: factCount(built.dossier), sources: built.dossier.sources.length, cost_usd: built.dossier.cost_usd });
    await d.post(i, built.dossier).catch((err) => log('enterprise_intake_dossier_backfill_post_failed', 'failure', { intake_id: intakeId, message: String(err?.message || err).slice(0, 200) }));
    return 'filled';
  } catch (err) {
    log('enterprise_intake_dossier_backfill_failed', 'failure', { intake_id: intakeId, message: String((err as Error)?.message || err).slice(0, 200) });
    return 'failed';
  } finally {
    if (claimed) await releaseResearch(intakeId).catch(() => log('enterprise_intake_research_release_failed', 'failure', { intake_id: intakeId }));
  }
}

/** Sweep: the researched intakes still missing a retryable dossier, oldest first, a few per run. */
export async function syncDossierBackfill(limit = 2): Promise<{ filled: number; failed: number }> {
  const out = { filled: 0, failed: 0 };
  const rows = await EnterpriseIntake.findAll({
    attributes: ['id'],
    where: {
      researched_at: { [Op.ne]: null },
      [Op.and]: [literal(`(research->'dossier_status'->>'reason') IN ('failed','unreadable','daily_cap')`),
        literal(`COALESCE((research->'dossier_status'->>'attempts')::int, 0) < ${MAX_DOSSIER_ATTEMPTS}`)],
    } as Record<string | symbol, unknown>,
    order: [['researched_at', 'ASC']],
    limit,
  });
  for (const r of rows) {
    const res = await backfillDossier(r.id);
    if (res === 'filled') out.filled += 1;
    else if (res === 'failed') out.failed += 1;
  }
  return out;
}
