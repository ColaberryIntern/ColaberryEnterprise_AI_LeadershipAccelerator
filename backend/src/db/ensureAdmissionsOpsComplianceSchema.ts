import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO7.3): Compliance.
 *
 *   admissions_ops_agency_requests        what a workforce agency (TWC, WIOA, a Workforce Solutions board) asked for,
 *                                         when it arrived and when it is due. Entered by staff: no agency mailbox is
 *                                         read (M0 Q4 A). UNIQUE request_key (agency, student, what, received_on), so
 *                                         logging the same request twice keeps one. due_on is a DATE, counted in Central.
 *   admissions_ops_compliance_documents   the documents a student's funding needs (signed enrollment form, eligibility
 *                                         letter, attendance sign-off) and where each stands. UNIQUE doc_key (student,
 *                                         kind, period): recording a state again updates the one row. Named staff only.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts. Rollback: the tables stay in place and unused.
 */
export const COMPLIANCE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_agency_requests (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     request_key VARCHAR(64) NOT NULL,
     agency VARCHAR(120) NOT NULL,
     enrollment_id UUID,
     subject_label VARCHAR(200) NOT NULL,
     asked TEXT NOT NULL,
     received_on DATE NOT NULL,
     due_on DATE NOT NULL,
     status VARCHAR(24) NOT NULL,
     created_by VARCHAR(128) NOT NULL,
     updated_by VARCHAR(128) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_agency_requests_key ON admissions_ops_agency_requests (request_key)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_agency_requests_due ON admissions_ops_agency_requests (status, due_on)`,
  `CREATE TABLE IF NOT EXISTS admissions_ops_compliance_documents (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     doc_key VARCHAR(64) NOT NULL,
     enrollment_id UUID NOT NULL,
     kind VARCHAR(40) NOT NULL,
     period VARCHAR(20),
     state VARCHAR(16) NOT NULL,
     note TEXT,
     updated_by VARCHAR(128) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_compliance_documents_key ON admissions_ops_compliance_documents (doc_key)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_compliance_documents_enrollment ON admissions_ops_compliance_documents (enrollment_id)`,
];

export async function ensureAdmissionsOpsComplianceSchema(): Promise<void> {
  for (const sql of COMPLIANCE_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
