/**
 * Freshness (AO3.4): how fresh each system is, from its admissions_ops_source_sync_state row. Pure: given the adapter,
 * its row (or none) and the time, decide the status every screen shows. "Down means down": a failed last check is
 * down, whatever an earlier success said, and the last good pull is still shown so nobody mistakes it for current.
 *
 *   fixture adapter (not connected yet)                -> not_connected
 *   live, last check failed                            -> down
 *   live, never succeeded (no row, or no success yet)  -> stale, synced_at null ("never")
 *   live, last success older than the system's limit   -> stale
 *   live, otherwise                                    -> ok
 */
import type { SourceAdapter, SourceHealth, SystemId } from './sourceTypes';

/** How old a last good check may be before the system reads as stale, in minutes. Checks run every CHECK_EVERY_MIN. */
export const STALE_AFTER_MIN: Record<SystemId, number> = {
  app_colaberry: 15, ghl: 60, paysimple: 60, gmail: 60, zendesk: 60, tfc: 24 * 60, retool: 24 * 60, sheets: 24 * 60,
};
export const CHECK_EVERY_MIN = 5;

/** What Setup says about each system. "needed" is only for systems that are not connected yet. */
export const SYSTEM_SETUP: Record<SystemId, { connects_via: string; agent_reads: string; needed: string | null }> = {
  app_colaberry: { connects_via: "Reads this platform's own database, read only", agent_reads: 'Enrollment and academic status, cohort, portal access, enrollment date', needed: null },
  ghl: { connects_via: 'GHL API, read only (GET requests only)', agent_reads: 'Whether a person is a contact, and their tags', needed: null },
  paysimple: { connects_via: 'PaySimple API, read only (GET requests only)', agent_reads: 'Latest payment outcome, recurring schedule status, recent payments. Never card or bank details', needed: null },
  tfc: { connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'A read path into the TFC portal for contract status (an export or an API)' },
  retool: { connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'Which Retool tables matter, and read access to them' },
  gmail: { connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'Read access to the admissions inbox' },
  zendesk: { connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'A Zendesk OAuth client with read scope, approved once' },
  sheets: { connects_via: 'Not connected', agent_reads: 'Nothing yet', needed: 'Which sheets, and read access to them' },
};

/** What Setup says once a system that started as a fixture is read live (AO10.3). */
export const LIVE_SETUP: Partial<Record<SystemId, { connects_via: string; agent_reads: string; needed: null }>> = {
  zendesk: { connects_via: 'Zendesk API, read only (read scope, GET requests only)', agent_reads: "Open tickets, and each person's tickets (subject, status, last update)", needed: null },
};

export interface SyncRow { status: SourceHealth; last_success_at: Date | null; last_attempt_at: Date | null; last_error_class: string | null }

export interface SystemFreshness {
  id: SystemId; name: string; record_for: string; connection: 'live' | 'fixture';
  connects_via: string; agent_reads: string; needed: string | null;
  status: SourceHealth;
  /** Last successful check (ISO), null when never. */
  synced_at: string | null;
  last_checked_at: string | null;
  error_class: string | null;
  stale_after_min: number;
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

export function statusOf(connection: 'live' | 'fixture', row: SyncRow | null, staleAfterMin: number, now: Date): SourceHealth {
  if (connection !== 'live') return 'not_connected';
  if (!row) return 'stale';
  if (row.status === 'down') return 'down';
  if (!row.last_success_at) return 'stale';
  const ageMin = (now.getTime() - new Date(row.last_success_at).getTime()) / 60_000;
  return ageMin > staleAfterMin ? 'stale' : 'ok';
}

export function toFreshness(adapter: Pick<SourceAdapter, 'id' | 'name' | 'recordFor' | 'connection'>, row: SyncRow | null, now: Date): SystemFreshness {
  const limit = STALE_AFTER_MIN[adapter.id];
  const live = adapter.connection === 'live';
  return {
    id: adapter.id, name: adapter.name, record_for: adapter.recordFor, connection: adapter.connection, ...SYSTEM_SETUP[adapter.id], ...(live ? LIVE_SETUP[adapter.id] : {}),
    status: statusOf(adapter.connection, row, limit, now),
    synced_at: live ? iso(row?.last_success_at) : null,
    last_checked_at: live ? iso(row?.last_attempt_at) : null,
    error_class: live && row?.status === 'down' ? row.last_error_class : null,
    stale_after_min: limit,
  };
}

/** A live system is due a check when it has never been checked or its last check is older than CHECK_EVERY_MIN. */
export function isDue(connection: 'live' | 'fixture', row: SyncRow | null, now: Date): boolean {
  if (connection !== 'live') return false;
  if (!row?.last_attempt_at) return true;
  return now.getTime() - new Date(row.last_attempt_at).getTime() > CHECK_EVERY_MIN * 60_000;
}
