/**
 * contentRetention - delete marketplace job text 24 hours after it arrived (Marketplace Intake MK1.4,
 * CC-20261206-ab28). Ali, 2026-12-06: keep only what is ours (job id, link, score, our reasoning, our notes); the job
 * text is used while scoring and drafting, then deleted. The rule itself lives in retentionPolicy.ts.
 *
 * purgeExpiredContent(now) runs two idempotent steps:
 *   1. ONE UPDATE over every row whose text is still present and whose clock (content_fetched_at, else created_at) is
 *      RETENTION_HOURS old or more: title becomes "<Source> job <id>"; description, raw, client, budget_min/max,
 *      proposals_count and posted_at become NULL; skills becomes '{}'; content_purged_at is set. A single statement,
 *      so a failure leaves nothing half-written.
 *   2. Every purged row still in status `new` (never scored) moves to `expired` as the 'retention' system actor.
 *      This step selects from the table each run rather than from step 1's result, so a transition that failed last
 *      hour is finished by the next run.
 * Score, band, breakdown, matched ids, status (other than new -> expired), url, source ids, pulled_by and Basecamp
 * links are ours and are never touched.
 *
 * Failure handling: step 1 failing is logged with an error_class and rethrown (the cron wrapper records the failed
 * run; the next hourly run retries, and read-time masking in toOpportunity keeps the text hidden meanwhile). One row
 * failing step 2 is logged and counted; the rest continue. No in-process retry: the hourly schedule is the retry.
 * Not handled: a database that is down for days (the text stays masked on read, but stays stored until it returns).
 */
import { sequelize } from '../../config/database';
import { transitionOpportunity } from './opportunityRepo';
import { purgedTitleSql, RETENTION_MS } from './retentionPolicy';

const RETENTION = { kind: 'system' as const, name: 'retention' };

export interface PurgeRun { purged: number; expired: number; failed: Array<{ id: string; errorClass: string }> }

function logFailure(event: string, err: unknown, context: Record<string, unknown>): string {
  const errorClass = err instanceof Error ? err.name : 'UnknownError';
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend', event, outcome: 'failure',
    error_class: errorClass, context: { ...context, message: err instanceof Error ? err.message : String(err) },
  }));
  return errorClass;
}

export const PURGE_SQL = `
  UPDATE marketplace_opportunities
     SET title = ${purgedTitleSql()}, description = NULL, raw = NULL, skills = '{}', client = NULL,
         budget_min = NULL, budget_max = NULL, proposals_count = NULL, posted_at = NULL,
         content_purged_at = $1, updated_at = $1
   WHERE content_purged_at IS NULL
     AND COALESCE(content_fetched_at, created_at) <= $2
  RETURNING id`;

export const EXPIRE_CANDIDATES_SQL = `
  SELECT id FROM marketplace_opportunities
   WHERE status = 'new' AND content_purged_at IS NOT NULL
   ORDER BY content_purged_at
   LIMIT 500`;

/** Delete job text older than the retention window and expire the never-scored rows it leaves behind. */
export async function purgeExpiredContent(now: Date = new Date()): Promise<PurgeRun> {
  const cutoff = new Date(now.getTime() - RETENTION_MS);
  const run: PurgeRun = { purged: 0, expired: 0, failed: [] };
  try {
    const [rows] = await sequelize.query(PURGE_SQL, { bind: [now, cutoff] });
    run.purged = (rows as unknown[]).length;
  } catch (err) {
    logFailure('marketplace_content_purge_failed', err, { cutoff: cutoff.toISOString() });
    throw err;
  }
  const [candidates] = await sequelize.query(EXPIRE_CANDIDATES_SQL);
  for (const { id } of candidates as Array<{ id: string }>) {
    try {
      const r = await transitionOpportunity(id, 'expired', RETENTION, 'job text deleted after 24 hours before it was scored');
      if (!r.same) run.expired += 1;
    } catch (err) {
      run.failed.push({ id, errorClass: logFailure('marketplace_content_expire_failed', err, { opportunityId: id }) });
    }
  }
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'marketplace_content_purge',
    outcome: run.failed.length ? 'partial' : 'success', context: { purged: run.purged, expired: run.expired, failed: run.failed.length },
  }));
  return run;
}
