import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO5.1): alerts, the exception queue behind Today.
 *
 *   admissions_ops_alerts       one row per (trigger, subject, day). UNIQUE on that triple, written with
 *                               ON CONFLICT DO NOTHING semantics, so running the evaluators twice in a day adds nothing.
 *                               systems_checked lists every system the evaluator read for it.
 *   admissions_ops_alert_runs   one row per (trigger, day): how the trigger's last run ended (ok, suppressed because a
 *                               source was down, or needs a system that is not connected) and how many alerts it found.
 *                               Upserted, so the day's latest run is the one shown.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const ALERT_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_alerts (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     trigger VARCHAR(48) NOT NULL,
     section VARCHAR(32) NOT NULL,
     subject_kind VARCHAR(16) NOT NULL,
     subject_ref VARCHAR(128) NOT NULL,
     subject_label VARCHAR(200) NOT NULL,
     alert_day DATE NOT NULL,
     reason TEXT NOT NULL,
     systems_checked JSONB NOT NULL,
     status VARCHAR(16) NOT NULL DEFAULT 'open',
     assignee VARCHAR(128),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_alerts_unique ON admissions_ops_alerts (trigger, subject_ref, alert_day)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_alerts_day_status ON admissions_ops_alerts (alert_day, status)`,
  `CREATE TABLE IF NOT EXISTS admissions_ops_alert_runs (
     trigger VARCHAR(48) NOT NULL,
     run_day DATE NOT NULL,
     outcome VARCHAR(16) NOT NULL,
     detail TEXT,
     systems_checked JSONB NOT NULL,
     alerts_found INTEGER NOT NULL,
     ran_at TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (trigger, run_day)
   )`,
];

export async function ensureAdmissionsOpsAlertsSchema(): Promise<void> {
  for (const sql of ALERT_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
