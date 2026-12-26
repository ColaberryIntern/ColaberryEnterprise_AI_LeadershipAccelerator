import type { SessionRow, SessionStore } from '../connectSessionService';

/** In-memory connect_sessions for tests: ids are lowercase UUIDs, inserts are counted. */
export function memorySessionStore(): SessionStore & { rows: SessionRow[]; inserts: number } {
  const rows: SessionRow[] = [];
  let n = 0;
  const store = {
    rows,
    inserts: 0,
    async insert(row: { field_lead_source_id: string; correlation_id: string }): Promise<SessionRow> {
      store.inserts += 1;
      const full: SessionRow = {
        id: `5e550000-0000-4000-8000-${String(++n).padStart(12, '0')}`, visitor_id: null, created_at: new Date(2000 + n), ...row,
      };
      rows.push(full);
      return full;
    },
    async findById(id: string): Promise<SessionRow | null> {
      return rows.find((r) => r.id === id) || null;
    },
  };
  return store;
}
