/**
 * AN3.1 Needs you: the counts behind the sidebar's Needs you group, one per row the caller may open.
 *
 * Failure-first:
 *  - Each counter runs under its own timeout (COUNTER_TIMEOUT_MS) in parallel; one that throws or times out comes back as
 *    { count: null, unavailable: true, errorClass } and the others still answer. No retry here: the sidebar polls every
 *    60 s (M0 Q3), which is the retry.
 *  - Gov is the expensive one (a few queries per live contract), so its result is cached for GOV_CACHE_MS, keyed by the
 *    viewer's email AND section set: viewer B is never served viewer A's number. Only successes are cached; a failure is
 *    retried on the next call. The cache holds at most GOV_CACHE_MAX entries (oldest dropped first).
 *  - Not handled: a counter that hangs keeps its query running after the timeout (withTimeout does not cancel); the pool's
 *    own statement timeout bounds that.
 * Read only: nothing here writes.
 */
import type { AuthPayload } from '../../middlewares/authMiddleware';
import { adminAllowedSections } from '../../middlewares/authMiddleware';
import { gateAllowsPath } from '../../middlewares/mgmtSectionGate';
import { reviewerKind } from '../career/careerMentorScopeService';
import { classifyError } from '../../utils/errorClassifier';
import { withTimeout } from '../../utils/withTimeout';
import { COUNTERS, countGovWaiting } from './needsYouCounters';
import { NEEDS_YOU_ROWS, type NeedsYouKey, type NeedsYouRowDef } from './needsYouRows';

export const COUNTER_TIMEOUT_MS = 8000;
export const GOV_CACHE_MS = 60_000;
export const GOV_CACHE_MAX = 200;

export type NeedsYouRow =
  | { key: NeedsYouKey; count: number }
  | { key: NeedsYouKey; count: null; unavailable: true; errorClass: string };
export interface NeedsYouOut { rows: NeedsYouRow[] }

/** May this caller open the list behind this row? The global gate for the list's path, then the list route's own guard. */
export function rowVisible(row: NeedsYouRowDef, viewer: AuthPayload): boolean {
  if (!gateAllowsPath(viewer, row.apiPath)) return false;
  if (row.guard.kind === 'admin') return true;
  if (row.guard.kind === 'section') return adminAllowedSections(viewer).includes(row.guard.section);
  return reviewerKind({ sub: viewer.sub, email: viewer.email, role: viewer.role, mgmt_role: viewer.mgmt_role,
    enrollmentId: (viewer as unknown as { enrollment_id?: string | null }).enrollment_id ?? null }) !== 'none';
}

const govCache = new Map<string, { at: number; count: number | null }>();
/** Test seam: forget every cached Gov count. */
export function clearNeedsYouCache(): void { govCache.clear(); }

function govKey(viewer: AuthPayload, sections: readonly string[]): string {
  return `${String(viewer.email ?? '').toLowerCase()}|${[...sections].sort().join(',')}`;
}

async function govCount(viewer: AuthPayload, now: number): Promise<number | null> {
  const sections = adminAllowedSections(viewer);
  const key = govKey(viewer, sections);
  const hit = govCache.get(key);
  if (hit && now - hit.at < GOV_CACHE_MS) return hit.count;
  const count = await countGovWaiting({ email: String(viewer.email ?? ''), sections });
  govCache.delete(key);
  govCache.set(key, { at: now, count });
  while (govCache.size > GOV_CACHE_MAX) govCache.delete(govCache.keys().next().value as string);
  return count;
}

function count(row: NeedsYouRowDef, viewer: AuthPayload, now: number): Promise<number | null> {
  if (row.key === 'gov_waiting') return govCount(viewer, now);
  return COUNTERS[row.key](viewer);
}

function logJson(level: 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context }));
}

export async function buildNeedsYou(viewer: AuthPayload, opts: { correlationId: string; now?: number }): Promise<NeedsYouOut> {
  const now = opts.now ?? Date.now();
  const visible = NEEDS_YOU_ROWS.filter((r) => rowVisible(r, viewer));
  const rows = await Promise.all(visible.map(async (row): Promise<NeedsYouRow> => {
    const started = Date.now();
    try {
      const n = await withTimeout(count(row, viewer, now), COUNTER_TIMEOUT_MS, `needs-you ${row.key}`);
      // A gov workspace that is not configured has no number, which is not the same as zero.
      if (n === null) return { key: row.key, count: null, unavailable: true, errorClass: 'NotConfigured' };
      return { key: row.key, count: n };
    } catch (err) {
      const errorClass = classifyError(err);
      logJson('warn', 'needs_you_counter_failed', { correlation_id: opts.correlationId, outcome: 'failure', error_class: errorClass,
        duration_ms: Date.now() - started, context: { row: row.key } });
      return { key: row.key, count: null, unavailable: true, errorClass };
    }
  }));
  return { rows };
}
