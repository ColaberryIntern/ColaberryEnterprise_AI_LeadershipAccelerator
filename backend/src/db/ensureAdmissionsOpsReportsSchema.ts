import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO8.1): report runs.
 *
 *   admissions_ops_report_runs  one row per report and period (UNIQUE run_key = report|period_key): building the same
 *                               report and period again refreshes that one run, never a second. figures holds the
 *                               built figures, each with its source and pull time. status: built | needs_system |
 *                               approved | held; who approved distribution and when (AO8.2) live on the row. An
 *                               approved run is never rebuilt over.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts. Rollback: the table stays in place and unused.
 */
export const REPORTS_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_report_runs (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     run_key VARCHAR(80) NOT NULL,
     report VARCHAR(40) NOT NULL,
     period_key VARCHAR(16) NOT NULL,
     period_start DATE NOT NULL,
     period_end DATE NOT NULL,
     status VARCHAR(16) NOT NULL,
     figures JSONB NOT NULL,
     built_by VARCHAR(128) NOT NULL,
     built_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     approved_by VARCHAR(128),
     approved_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_report_runs_key ON admissions_ops_report_runs (run_key)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_report_runs_report ON admissions_ops_report_runs (report, period_start)`,
];

export async function ensureAdmissionsOpsReportsSchema(): Promise<void> {
  for (const sql of REPORTS_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
