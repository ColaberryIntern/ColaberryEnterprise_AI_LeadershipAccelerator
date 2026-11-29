import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO3.3): identity links. One row per (Enterprise student, system, that system's id):
 * how the match was made, its confidence, and whether it is linked or waiting for a person. The Enterprise student id is
 * the platform enrollment id (app.colaberry is the system of record for enrollment). UNIQUE on the triple, so re-running
 * the matcher inserts nothing twice. Additive only; awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const IDENTITY_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_identity_links (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     enterprise_ref VARCHAR(64) NOT NULL,
     system VARCHAR(32) NOT NULL,
     system_id VARCHAR(128) NOT NULL,
     match_method VARCHAR(16) NOT NULL,
     confidence VARCHAR(8) NOT NULL,
     status VARCHAR(16) NOT NULL,
     reason TEXT,
     decided_by VARCHAR(128),
     decided_at TIMESTAMPTZ,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_identity_links_unique ON admissions_ops_identity_links (enterprise_ref, system, system_id)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_identity_links_status ON admissions_ops_identity_links (status)`,
];

export async function ensureAdmissionsOpsIdentitySchema(): Promise<void> {
  for (const sql of IDENTITY_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
