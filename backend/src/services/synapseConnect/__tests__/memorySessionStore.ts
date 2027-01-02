import type { SessionInsert, SessionRow, SessionStore } from '../connectSessionService';
import { burstIds } from '../connectScanner';

export type MemorySessionRow = SessionRow & { client_key: string | null };

/** What the real store returns: a SessionRow, without the stored client key. */
const publicRow = ({ client_key: _key, ...row }: MemorySessionRow): SessionRow => ({ ...row });

/**
 * In-memory connect_sessions for tests: ids are lowercase UUIDs, inserts and resumes are counted.
 * `clock` sets created_at for each insert (default: 2000 ms + n, as before), so burst-window tests control time.
 * markScannerBurst applies connectScanner.burstIds, the TypeScript statement of BURST_SQL.
 */
export function memorySessionStore(clock?: () => Date): SessionStore & { rows: MemorySessionRow[]; inserts: number; resumes: number; burstCalls: number } {
  const rows: MemorySessionRow[] = [];
  let n = 0;
  const store = {
    rows,
    inserts: 0,
    resumes: 0,
    burstCalls: 0,
    async insert(row: SessionInsert): Promise<SessionRow> {
      store.inserts += 1;
      n += 1;
      const full: MemorySessionRow = {
        id: `5e550000-0000-4000-8000-${String(n).padStart(12, '0')}`, visitor_id: null, created_at: clock ? clock() : new Date(2000 + n),
        field_lead_source_id: row.field_lead_source_id, correlation_id: row.correlation_id, is_internal: row.is_internal === true,
        is_scanner: row.is_scanner === true, client_key: row.client_key ?? null, visit_count: 1,
      };
      rows.push(full);
      return publicRow(full);
    },
    async findById(id: string): Promise<SessionRow | null> {
      const r = rows.find((x) => x.id === id);
      return r ? publicRow(r) : null;
    },
    /** Mirrors RESUME_SQL: count + 1, internal only ever turns on. */
    async resume(id: string, internal: boolean): Promise<SessionRow | null> {
      const r = rows.find((x) => x.id === id);
      if (!r) return null;
      store.resumes += 1;
      r.visit_count += 1;
      r.is_internal = r.is_internal || internal;
      return publicRow(r);
    },
    /** Mirrors BURST_SQL: marks the burst, returns only the ids it newly turned on. */
    async markScannerBurst(id: string, clientKey: string): Promise<string[]> {
      store.burstCalls += 1;
      const ids = new Set(burstIds(rows, id, clientKey));
      const fresh = rows.filter((r) => ids.has(r.id) && !r.is_scanner);
      fresh.forEach((r) => { r.is_scanner = true; });
      return fresh.map((r) => r.id);
    },
  };
  return store;
}
