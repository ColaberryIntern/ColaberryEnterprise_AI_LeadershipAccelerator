/**
 * govExtractionReaper - close out extraction jobs whose process is gone (RND-26).
 *
 * WHAT WENT WRONG
 * `executeExtractionJob` is fire-and-forget. It writes `status: 'running'` and then does
 * the work in a floating promise. If the process ends in between - a deploy recreating
 * the container, an OOM kill, a restart - nobody ever writes `completed_at`, and the row
 * stays `running` for good. Nothing reaped it, so production accumulated 8 of them, aged
 * 215 to 874 hours.
 *
 * WHY THAT IS A LIVE BUG AND NOT UNTIDY DATA
 * Two consequences, both user-facing:
 *
 *  1. `startGovExtraction` reuses any job in `queued`/`running` for the same bytes, so an
 *     ORPHAN permanently blocks re-extracting that ZIP. Re-uploading returns the dead
 *     job's id forever. Two of the eight were in exactly that state: no completed run of
 *     those bytes existed, so those two ZIPs could never be extracted again.
 *  2. `getGovExtractionStatus` answers `{ status: 'running' }` from the same row, so the
 *     board reads "analyzing" on a job that died five weeks ago.
 *
 * WHY THE WINDOW IS WHAT IT IS
 * Measured, not guessed. Across the 93 completed jobs in production the SLOWEST took
 * 54.5 seconds, p99 51.8s, average 10.4s. Fifteen minutes is roughly sixteen times the
 * observed worst case, which is wide enough that a genuinely slow-but-alive job is never
 * reaped and narrow enough that a dead one is cleared within the hour rather than the
 * month.
 *
 * WHY NO CRON
 * The reap runs lazily, at the only moment its result changes an outcome: when someone
 * asks for an extraction. That needs no schedule to register, cannot drift out of sync
 * with a deploy, and costs one bounded UPDATE on a path that is already doing database
 * work. `reapStaleGovExtractions` is exported unscoped as well, so a sweep or a future
 * cron can call it without this module changing.
 *
 * IDEMPOTENCY
 * Reaping is safe to run any number of times: the UPDATE's own WHERE clause requires
 * `queued`/`running`, so a row it already reaped no longer matches. Two reapers racing
 * cannot double-write, and a reap that finds nothing is a no-op returning 0.
 */
import { Op } from 'sequelize';
import GovExtractionJob from '../../../models/GovExtractionJob';

/**
 * How long a job may sit in `queued`/`running` before it is presumed orphaned.
 *
 * Exported so a test can pin it against the evidence above rather than restating a
 * magic number, and so the one number lives in one place.
 */
export const GOV_EXTRACTION_STALE_AFTER_MS = 15 * 60 * 1000;

/** The message written onto a reaped row, so the board says something true. */
export const GOV_EXTRACTION_REAPED_MESSAGE =
  'Extraction stopped before it finished, most likely because the server restarted. Upload the ZIP again to retry.';

/** The statuses a reap considers unfinished. Kept here so the bound and the query agree. */
const UNFINISHED: readonly string[] = ['queued', 'running'];

export interface ReapScope {
  /** Narrow the reap to one tenant. Omit for every tenant. */
  tenantId?: string;
  /** Narrow the reap to one qualification. Omit for every qualification. */
  qualificationKey?: string;
  /** Overridable for tests; defaults to now. */
  now?: Date;
}

/** The cutoff a job must have been created before to count as stale. */
export function staleBefore(now: Date = new Date()): Date {
  return new Date(now.getTime() - GOV_EXTRACTION_STALE_AFTER_MS);
}

/**
 * Mark every unfinished job older than the window as failed, and return how many were
 * closed. Writes `completed_at`, which is what stops the board reading "analyzing" and
 * what stops the row being reused as an in-flight job.
 *
 * Never throws: a reap that fails must not stop the extraction it was clearing the way
 * for. The caller's work is strictly more important than the tidying.
 */
export async function reapStaleGovExtractions(scope: ReapScope = {}): Promise<number> {
  const now = scope.now ?? new Date();
  const where: Record<string, unknown> = {
    status: { [Op.in]: UNFINISHED },
    created_at: { [Op.lt]: staleBefore(now) },
  };
  if (scope.tenantId) where.tenant_id = scope.tenantId;
  if (scope.qualificationKey) where.qualification_key = scope.qualificationKey;

  try {
    const [count] = await GovExtractionJob.update(
      { status: 'failed', error_message: GOV_EXTRACTION_REAPED_MESSAGE, completed_at: now } as never,
      { where: where as never },
    );
    if (count > 0) {
      console.warn(JSON.stringify({
        timestamp: now.toISOString(), level: 'warn', service: 'backend',
        event: 'gov_extraction_jobs_reaped', outcome: 'success',
        context: {
          reaped: count,
          stale_after_ms: GOV_EXTRACTION_STALE_AFTER_MS,
          tenant_id: scope.tenantId ?? null,
          qualification_key: scope.qualificationKey ?? null,
        },
      }));
    }
    return count;
  } catch (err: any) {
    console.error(JSON.stringify({
      timestamp: now.toISOString(), level: 'error', service: 'backend',
      event: 'gov_extraction_reap_failed', outcome: 'failure',
      error_class: err?.constructor?.name ?? 'Error',
      context: { message: err?.message, tenant_id: scope.tenantId ?? null },
    }));
    return 0;
  }
}
