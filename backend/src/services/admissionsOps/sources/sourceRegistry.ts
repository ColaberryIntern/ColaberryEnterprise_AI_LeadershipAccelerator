/**
 * The source registry (AO3.1): one adapter per system, each behind its own Guard (timeout, capped retry, breaker),
 * and the writer for admissions_ops_source_sync_state. Callers ask the registry, never an adapter directly, so a real
 * adapter replaces a fixture (AO3.2) in one line here.
 *
 * recordHealth() is idempotent: one row per system, upserted. A failure updates status, attempt time and error only;
 * the last success time is kept, so "last good pull" survives an outage. Every check is logged as a structured event.
 */
import AdmissionsOpsSourceSyncState from '../../../models/AdmissionsOpsSourceSyncState';
import { FIXTURE_ADAPTERS } from './fixtureAdapters';
import { ghlAdapter } from './ghlAdapter';
import { paysimpleAdapter } from './paysimpleAdapter';
import { platformAdapter } from './platformAdapter';
import { zendeskLive } from './zendeskAdapter';
import { DEFAULT_GUARD, Guard, type GuardConfig } from './guardedCall';
import { SourceError, type PersonQuery, type SourceAdapter, type SourceHealth, type SourcePersonRef, type SystemId } from './sourceTypes';

export interface GuardedSource {
  adapter: SourceAdapter;
  guard: Guard;
  findPerson(q: PersonQuery): ReturnType<SourceAdapter['findPerson']>;
  statusFacts(id: string): ReturnType<SourceAdapter['statusFacts']>;
  history(id: string): ReturnType<SourceAdapter['history']>;
  /** AO3.3: ids this record holds for other systems; {} when the adapter has none. */
  linkedIds(id: string): Promise<Partial<Record<SystemId, string>>>;
  /** AO3.3: other records with the same name, for the possible-duplicates queue only; [] when unsupported. */
  sameName(id: string): Promise<SourcePersonRef[]>;
  /** AO4.1: name search for the search box; [] when the adapter has none. */
  searchName(name: string): Promise<SourcePersonRef[]>;
}

export function guarded(adapter: SourceAdapter, cfg: GuardConfig = DEFAULT_GUARD): GuardedSource {
  const guard = new Guard(adapter.id, cfg);
  return {
    adapter, guard,
    findPerson: (q) => guard.call('findPerson', () => adapter.findPerson(q)),
    statusFacts: (id) => guard.call('statusFacts', () => adapter.statusFacts(id)),
    history: (id) => guard.call('history', () => adapter.history(id)),
    linkedIds: (id) => (adapter.linkedIds ? guard.call('linkedIds', () => adapter.linkedIds!(id)) : Promise.resolve({})),
    sameName: (id) => (adapter.sameName ? guard.call('sameName', () => adapter.sameName!(id)) : Promise.resolve([])),
    searchName: (name) => (adapter.searchName ? guard.call('searchName', () => adapter.searchName!(name)) : Promise.resolve([])),
  };
}

// AO3.2 (M0 Q4 default): the systems this repo already reaches are read live; the rest stay fixtures (Not connected).
// AO10.3: Zendesk joins only when its three variables are set (zendeskClient.ts); otherwise it stays the fixture.
const LIVE: readonly SourceAdapter[] = [platformAdapter, ghlAdapter, paysimpleAdapter, ...(zendeskLive ? [zendeskLive] : [])];
const SOURCES = new Map<SystemId, GuardedSource>(
  FIXTURE_ADAPTERS.map((a) => [a.id, guarded(LIVE.find((l) => l.id === a.id) ?? a)]),
);

export function source(id: SystemId): GuardedSource {
  const s = SOURCES.get(id);
  if (!s) throw new SourceError('NotConnected', `no adapter registered for ${id}`, id);
  return s;
}
export function allSources(): GuardedSource[] { return [...SOURCES.values()]; }

export interface HealthRecord { system: SystemId; connection: 'live' | 'fixture'; status: SourceHealth; error_class: string | null; checked_at: Date }

/** Check one system through its guard and record the result. A thrown error is a 'down', never an exception. */
export async function checkAndRecord(s: GuardedSource, now: Date = new Date()): Promise<HealthRecord> {
  let status: SourceHealth; let errorClass: string | null = null; let message: string | null = null;
  try {
    const h = await s.guard.call('health', () => s.adapter.health());
    status = h.status; errorClass = h.error_class;
  } catch (err) {
    status = 'down';
    errorClass = err instanceof SourceError ? err.error_class : 'UpstreamUnavailable';
    message = String((err as Error)?.message ?? err).slice(0, 300);
  }
  const ok = status === 'ok';
  const values = { system: s.adapter.id, connection: s.adapter.connection, status, last_attempt_at: now, last_error_class: errorClass, last_error: message,
    updated_at: now, ...(ok ? { last_success_at: now } : {}) };
  await AdmissionsOpsSourceSyncState.upsert(values, {
    fields: ['connection', 'status', 'last_attempt_at', 'last_error_class', 'last_error', 'updated_at', ...(ok ? ['last_success_at' as const] : [])],
  });
  console.log(JSON.stringify({ timestamp: now.toISOString(), level: ok ? 'info' : 'warn', service: 'backend', event: 'admissions_ops_source_health',
    outcome: ok ? 'success' : 'failure', error_class: errorClass, context: { system: s.adapter.id, connection: s.adapter.connection, status } }));
  return { system: s.adapter.id, connection: s.adapter.connection, status, error_class: errorClass, checked_at: now };
}

export async function checkAllSources(now: Date = new Date()): Promise<HealthRecord[]> {
  return Promise.all(allSources().map((s) => checkAndRecord(s, now)));
}
