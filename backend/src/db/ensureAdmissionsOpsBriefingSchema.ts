import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO8.3): the morning briefing and the setting audit.
 *
 *   admissions_ops_briefings        one briefing per (Central day, recipient): UNIQUE brief_key, so a re-run of the
 *                                   schedule stores nothing twice. body holds the counts and the items to start with.
 *   admissions_ops_setting_changes  append-only audit of threshold and briefing-schedule edits: before, after, who, when.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts. Rollback: the tables stay in place and unused.
 */
export const BRIEFING_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_briefings (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     brief_key VARCHAR(200) NOT NULL,
     brief_day DATE NOT NULL,
     recipient VARCHAR(160) NOT NULL,
     body JSONB NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_briefings_key ON admissions_ops_briefings (brief_key)`,
  `CREATE TABLE IF NOT EXISTS admissions_ops_setting_changes (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     setting VARCHAR(80) NOT NULL,
     old_value JSONB,
     new_value JSONB,
     changed_by VARCHAR(128) NOT NULL,
     changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_setting_changes_at ON admissions_ops_setting_changes (changed_at)`,
];

export async function ensureAdmissionsOpsBriefingSchema(): Promise<void> {
  for (const sql of BRIEFING_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
