import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO6.4): the TFC audit.
 *
 *   admissions_ops_tfc_snapshots  one row per uploaded TFC export (M0 Q5 A: no TFC API; Taiwo uploads the CSV). Each row
 *                                 is a dated, validated snapshot: as_of is the export's own date, rows holds the
 *                                 validated accounts. UNIQUE content_hash (sha256 of the normalized file), so uploading
 *                                 the same file twice keeps one snapshot. Rows are never edited; a new export is a new
 *                                 snapshot.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts. Rollback: the table is left in place and unused; a
 * DROP is a manual step Ali approves.
 */
export const TFC_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_tfc_snapshots (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     content_hash VARCHAR(64) NOT NULL,
     file_name VARCHAR(200) NOT NULL,
     as_of DATE NOT NULL,
     row_count INTEGER NOT NULL,
     rows JSONB NOT NULL,
     uploaded_by VARCHAR(128) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_tfc_snapshots_hash ON admissions_ops_tfc_snapshots (content_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_tfc_snapshots_created ON admissions_ops_tfc_snapshots (created_at)`,
];

export async function ensureAdmissionsOpsTfcSchema(): Promise<void> {
  for (const sql of TFC_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
