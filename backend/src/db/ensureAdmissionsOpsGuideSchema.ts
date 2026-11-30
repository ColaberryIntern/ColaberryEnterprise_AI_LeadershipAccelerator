import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO9.1): the agent's mode per person.
 *
 *   admissions_ops_agent_modes  one row per person (PK person, lowercased email): answer or guide, the run number (bumped
 *                               by Stop, so a stale run is recognisable), who set it and when. No row means Answer.
 * The global on/off switch is a setting (admissions_ops_agent_enabled). Mode changes and switch flips are audited in
 * admissions_ops_setting_changes (AO8.3). Additive only; awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const GUIDE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_agent_modes (
     person VARCHAR(160) PRIMARY KEY,
     mode VARCHAR(16) NOT NULL,
     run INTEGER NOT NULL,
     set_by VARCHAR(128) NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
];

export async function ensureAdmissionsOpsGuideSchema(): Promise<void> {
  for (const sql of GUIDE_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
