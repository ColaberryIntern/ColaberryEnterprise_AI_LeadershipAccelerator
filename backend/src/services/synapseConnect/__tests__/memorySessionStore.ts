import type { SessionRow, SessionStore } from '../connectSessionService';

/** In-memory connect_sessions for tests: ids are lowercase UUIDs, inserts and resumes are counted. */
export function memorySessionStore(): SessionStore & { rows: SessionRow[]; inserts: number; resumes: number } {
  const rows: SessionRow[] = [];
  let n = 0;
  const store = {
    rows,
    inserts: 0,
    resumes: 0,
    async insert(row: { field_lead_source_id: string; correlation_id: string; is_internal?: boolean }): Promise<SessionRow> {
      store.inserts += 1;
      const full: SessionRow = {
        id: `5e550000-0000-4000-8000-${String(++n).padStart(12, '0')}`, visitor_id: null, created_at: new Date(2000 + n),
        field_lead_source_id: row.field_lead_source_id, correlation_id: row.correlation_id, is_internal: row.is_internal === true, visit_count: 1,
      };
      rows.push(full);
      return full;
    },
    async findById(id: string): Promise<SessionRow | null> {
      return rows.find((r) => r.id === id) || null;
    },
    /** Mirrors RESUME_SQL: count + 1, internal only ever turns on. */
    async resume(id: string, internal: boolean): Promise<SessionRow | null> {
      const r = rows.find((x) => x.id === id);
      if (!r) return null;
      store.resumes += 1;
      r.visit_count += 1;
      r.is_internal = r.is_internal || internal;
      return { ...r };
    },
  };
  return store;
}
