/**
 * Reads every system's freshness from admissions_ops_source_sync_state (AO3.4) and keeps it moving.
 *
 * Nothing else schedules health checks, so a read that finds a live system due (freshness.ts isDue) starts ONE
 * background check of all systems (single-flight: a second read while one runs starts nothing). The read itself
 * returns the stored state at once, so a slow or hanging system never slows Setup or Today; the guard caps each
 * check (timeout, capped retries, breaker). checkNow() is the person's "Check now": it waits for a check to finish.
 * Failure modes: a check that throws is logged with its class and leaves the stored rows as they were (which then
 * age into stale); a failed read of the table throws to the route (a 500), because nothing can be shown as current.
 */
import AdmissionsOpsSourceSyncState from '../../../models/AdmissionsOpsSourceSyncState';
import { allSources, checkAllSources } from './sourceRegistry';
import { SourceError } from './sourceTypes';
import { isDue, toFreshness, type SyncRow, type SystemFreshness } from './freshness';

let inFlight: Promise<void> | null = null;

function runCheck(): Promise<void> {
  if (!inFlight) {
    inFlight = checkAllSources()
      .then(() => undefined)
      .catch((err: unknown) => {
        console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'admissions_ops_source_check_failed',
          outcome: 'failure', error_class: err instanceof SourceError ? err.error_class : 'UpstreamUnavailable', context: { message: String((err as Error)?.message ?? err).slice(0, 200) } }));
      })
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

async function rows(): Promise<Map<string, SyncRow>> {
  const found = await AdmissionsOpsSourceSyncState.findAll();
  return new Map(found.map((r) => [r.system, { status: r.status, last_success_at: r.last_success_at, last_attempt_at: r.last_attempt_at, last_error_class: r.last_error_class }]));
}

/** All eight systems, in registry order, as stored now. Starts a background check if any live system is due. */
export async function readSystems(now: Date = new Date()): Promise<SystemFreshness[]> {
  const byId = await rows();
  const sources = allSources();
  if (sources.some((s) => isDue(s.adapter.connection, byId.get(s.adapter.id) ?? null, now))) void runCheck();
  return sources.map((s) => toFreshness(s.adapter, byId.get(s.adapter.id) ?? null, now));
}

/** A person asked for a fresh check: wait for one (joining a check already running), then read. */
export async function checkNow(): Promise<SystemFreshness[]> {
  await runCheck();
  return readSystems(new Date());
}

/** Test seam: whether a background check is running. */
export function checkRunning(): boolean { return inFlight !== null; }
