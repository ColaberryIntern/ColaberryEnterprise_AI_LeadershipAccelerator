/**
 * BrandWhatsWorking (Release 5, W4): Monday 6:00 to 10:45 AM Central, every 15 minutes. For each brand whose content
 * program is enabled, and only while BRAND_WHATS_WORKING_ENABLED is on: drafts the grid changes two weeks of results
 * support (gridProposals.ts) and stores each once (gridProposalStore.ts). It never changes the grid.
 *
 * WEEK. W = last Monday, the scorecard's own week_start, so the proposal and the scorecard read the same evaluation.
 *
 * IDEMPOTENT. Every tick drafts the same proposals from the same rows (the cutoffs are fixed), and the insert is
 * ON CONFLICT DO NOTHING, so the 20 ticks of a Monday write each one once. A change Ali dismissed within 28 days is not
 * proposed again.
 *
 * FAILURE. OFF, it returns `disabled` before reading anything. Each brand runs on its own: one failing is logged with its
 * error class and the next brand still runs; the next tick retries (nothing partial: one insert per proposal). If every
 * tick fails, there is no proposal this week and next week tries again. Nothing else depends on it.
 */
import { randomUUID } from 'crypto';
import { centralDateKey } from '../centralDate';
import { draftProposals } from './gridProposals';
import { sequelizeProposalStore, type ProposalStore } from './gridProposalStore';
import { listPrograms, type ProgramView } from './programStore';
import type { EvalRows } from './whatsWorking';
import { rankWeekFor, readEvalRows, whatsWorkingEnabled } from './whatsWorkingRank';

export const DISMISS_DAYS = 28;
const DAY_MS = 86_400_000;

export interface ProposalJobDeps {
  enabled: () => boolean;
  programs: () => Promise<ProgramView[]>;
  rows: (brandId: string) => Promise<EvalRows>;
  store: ProposalStore;
  now: () => Date;
  correlationId?: () => string;
}

export const defaultProposalJobDeps = (): ProposalJobDeps => ({
  enabled: () => whatsWorkingEnabled(), programs: listPrograms, rows: (b) => readEvalRows(b), store: sequelizeProposalStore, now: () => new Date(),
});

export interface BrandProposals { brand_id: string; week_start: string; drafted: number; created: number; existed: number; dismissed: number }
export type ProposalJobResult =
  | { outcome: 'disabled' }
  | { outcome: 'ran'; brands: BrandProposals[]; failed: Array<{ brand_id: string; error_class: string }> };

export async function runGridProposals(d: ProposalJobDeps = defaultProposalJobDeps()): Promise<ProposalJobResult> {
  const cid = (d.correlationId ?? randomUUID)();
  if (!d.enabled()) {
    log('info', 'brand_whats_working_proposals', cid, { outcome: 'disabled' });
    return { outcome: 'disabled' };
  }
  const started = Date.now();
  const now = d.now();
  const week = rankWeekFor(centralDateKey(now.getTime()));
  const since = new Date(now.getTime() - DISMISS_DAYS * DAY_MS);
  const brands: BrandProposals[] = [];
  const failed: Array<{ brand_id: string; error_class: string }> = [];
  for (const program of await d.programs()) {
    if (program.fields.enabled !== true) continue;
    try {
      const drafts = draftProposals(program, await d.rows(program.brand_id), week);
      const report: BrandProposals = { brand_id: program.brand_id, week_start: week, drafted: drafts.length, created: 0, existed: 0, dismissed: 0 };
      for (const draft of drafts) {
        if (await d.store.dismissedSince(draft, since)) { report.dismissed += 1; continue; }
        if (await d.store.insert(draft)) report.created += 1; else report.existed += 1;
      }
      brands.push(report);
    } catch (err) {
      const errorClass = (err as { error_class?: string; name?: string })?.error_class ?? (err as Error)?.name ?? 'UnknownError';
      failed.push({ brand_id: program.brand_id, error_class: errorClass });
      log('error', 'brand_whats_working_proposals_failed', cid, { brand_id: program.brand_id, message: String((err as Error)?.message ?? '').slice(0, 200) }, errorClass);
    }
  }
  log(failed.length ? 'error' : 'info', 'brand_whats_working_proposals', cid, {
    week_start: week, brands, failed: failed.length, duration_ms: Date.now() - started,
  }, failed.length ? 'PartialFailure' : undefined);
  return { outcome: 'ran', brands, failed };
}

function log(level: 'info' | 'error', event: string, correlationId: string, context: Record<string, unknown>, errorClass?: string): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'brand_content', event, correlation_id: correlationId,
    outcome: errorClass ? (errorClass === 'PartialFailure' ? 'partial' : 'failure') : (context.outcome === 'disabled' ? 'disabled' : 'success'),
    ...(errorClass ? { error_class: errorClass } : {}), context,
  });
  if (level === 'info') console.log(line); else console.error(line);
}
