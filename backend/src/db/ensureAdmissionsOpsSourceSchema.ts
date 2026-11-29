import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO3.1): per-system sync state, the one place every freshness label is read from.
 * One row per source system (primary key), upserted on each health check, so re-running a check never adds rows.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts. Rollback leaves the table in place unused.
 */
export const SOURCE_SYNC_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_source_sync_state (
     system VARCHAR(32) PRIMARY KEY,
     connection VARCHAR(16) NOT NULL,
     status VARCHAR(16) NOT NULL,
     last_success_at TIMESTAMPTZ,
     last_attempt_at TIMESTAMPTZ NOT NULL,
     last_error_class VARCHAR(32),
     last_error TEXT,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
];

export async function ensureAdmissionsOpsSourceSchema(): Promise<void> {
  for (const sql of SOURCE_SYNC_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
