/**
 * The one interface every source system sits behind (AO3.1, kit SPEC 5.2). Each of the eight systems answers the same
 * three typed reads within its own domain, plus health() and lastSyncedAt(). Release 2 starts every system on a
 * fixture adapter; real read-only adapters replace them one system at a time (AO3.2) without any caller changing.
 * Enterprise reads, compares and links. It never copies and then owns another system's fields.
 */
import type { SystemId } from '../todaySchema';

export type { SystemId };
export type SourceHealth = 'ok' | 'stale' | 'down' | 'not_connected';

/** Stable error classes (CLAUDE.md Observability: never a bare Error in a production path). */
export class SourceError extends Error {
  constructor(readonly error_class: 'TimeoutError' | 'AuthError' | 'UpstreamUnavailable' | 'ContractViolation' | 'NotConnected' | 'CircuitOpen', message: string, readonly system: SystemId) {
    super(message);
    this.name = error_class;
  }
}
/** Only these are worth retrying; an auth or contract failure will fail the same way again. */
export const RETRYABLE = new Set<SourceError['error_class']>(['TimeoutError', 'UpstreamUnavailable']);

/** How a person is looked up. A name alone is deliberately not a key (kit rule: never merge on a name). */
export type PersonQuery = { email: string } | { phone: string } | { systemId: string };

/** A person as one system knows them: its own id, and the keys it holds for matching. No other fields are copied. */
export interface SourcePersonRef { system: SystemId; system_id: string; email: string | null; phone: string | null; display_name: string }

/** One of the four separate statuses, as this system states it, with when it said so. Never derived from another. */
export interface StatusFact {
  system: SystemId;
  kind: 'academic' | 'contract' | 'financial' | 'placement' | 'lead';
  value: string;
  detail: string | null;
  /** ISO time the source recorded it; for a source that keeps no such time (the platform's enrollment status), the
   *  time it was read. Screens label it "as of", never "changed on". */
  as_of: string;
}

/** One event in a person's history, as the source recorded it. */
export interface SourceEvent { system: SystemId; at: string; kind: string; summary: string; ref: string | null }

export interface SourceAdapter {
  readonly id: SystemId;
  readonly name: string;
  readonly recordFor: string;
  /** 'fixture' until a real, confirmed read path replaces it. Setup shows "Not connected" for fixtures. */
  readonly connection: 'live' | 'fixture';
  health(): Promise<{ status: SourceHealth; error_class: string | null }>;
  lastSyncedAt(): Promise<Date | null>;
  findPerson(q: PersonQuery): Promise<SourcePersonRef[]>;
  statusFacts(systemId: string): Promise<StatusFact[]>;
  history(systemId: string): Promise<SourceEvent[]>;
  /** AO3.3, the system of record only: ids this record already holds for other systems (e.g. a PaySimple customer id). */
  linkedIds?(systemId: string): Promise<Partial<Record<SystemId, string>>>;
  /** AO3.3, the system of record only: OTHER records with the same name. Used ONLY to queue possible duplicates for a
   *  person; a name never links anything. */
  sameName?(systemId: string): Promise<SourcePersonRef[]>;
  /** AO4.1: people whose name CONTAINS this text, for the search box only (a person picks the result; nothing is
   *  linked or merged on it). Implementations must treat the text as data: parameterized, LIKE wildcards escaped. */
  searchName?(name: string): Promise<SourcePersonRef[]>;
}
