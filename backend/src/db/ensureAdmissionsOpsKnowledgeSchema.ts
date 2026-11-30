import { sequelize } from '../config/database';

/**
 * Admissions & Ops Command Center (AO5.4): Knowledge.
 *
 *   admissions_ops_knowledge_documents  one row per VERSION of a policy, procedure, leadership decision or template.
 *                                       doc_key ties the versions together; UNIQUE (doc_key, version). Rows are never
 *                                       edited: a change is a new version. effective_on is a DATE (shown in Central).
 *   admissions_ops_saved_findings       an investigation's conclusion and open questions, attached to a student.
 *                                       UNIQUE finding_key (the student plus the conclusion), so saving the same finding
 *                                       twice keeps one.
 * Additive only; awaited at boot through boot/admissionsOpsBoot.ts.
 */
export const KNOWLEDGE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS admissions_ops_knowledge_documents (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     doc_key VARCHAR(64) NOT NULL,
     kind VARCHAR(16) NOT NULL,
     title VARCHAR(200) NOT NULL,
     area VARCHAR(64) NOT NULL,
     version INTEGER NOT NULL,
     effective_on DATE NOT NULL,
     status VARCHAR(16) NOT NULL,
     body TEXT NOT NULL,
     channel VARCHAR(64),
     created_by VARCHAR(128) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_knowledge_documents_version ON admissions_ops_knowledge_documents (doc_key, version)`,
  `CREATE TABLE IF NOT EXISTS admissions_ops_saved_findings (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     finding_key VARCHAR(64) NOT NULL,
     enterprise_ref VARCHAR(64) NOT NULL,
     subject_label VARCHAR(200) NOT NULL,
     conclusion TEXT NOT NULL,
     open_questions JSONB NOT NULL,
     created_by VARCHAR(128) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_saved_findings_key ON admissions_ops_saved_findings (finding_key)`,
  `CREATE INDEX IF NOT EXISTS idx_admissions_ops_saved_findings_ref ON admissions_ops_saved_findings (enterprise_ref)`,
];

export async function ensureAdmissionsOpsKnowledgeSchema(): Promise<void> {
  for (const sql of KNOWLEDGE_STATEMENTS) {
    try {
      await sequelize.query(sql);
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'admissions_ops_schema_stmt_failed', outcome: 'failure',
        error_class: e?.name ?? 'DatabaseError', context: { message: String(e?.message ?? '').slice(0, 200), stmt: sql.slice(0, 60) } }));
    }
  }
}
