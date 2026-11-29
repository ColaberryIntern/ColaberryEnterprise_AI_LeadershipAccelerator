import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO5.2): enrollment targets, set by leadership. APPEND-ONLY: every edit is a new row
 * carrying who set it and when, so the history of a target is the rows themselves. The current target for a day is
 * the latest-set row whose period covers it. Additive only; awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const TARGET_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_targets (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     label VARCHAR(80) NOT NULL,
     target INTEGER NOT NULL,
     starts_on DATE NOT NULL,
     ends_on DATE NOT NULL,
     assumed_rate NUMERIC(5,4) NOT NULL,
     set_by VARCHAR(128) NOT NULL,
     set_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     note TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_targets_period ON admissions_ops_targets (starts_on, ends_on, set_at)`,
];

export async function ensureAdmissionsOpsTargetsSchema(): Promise<void> {
  for (const sql of TARGET_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
