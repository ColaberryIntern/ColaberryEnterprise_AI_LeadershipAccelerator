import { QueryTypes } from 'sequelize';
import type { BundleRow, DocumentRow, GapRow, MemberRow, QualificationRow, RecordSource, SubmissionRow } from './govProjectRecord';

/**
 * The SQL behind govProjectRecord (GP2, CC-20261205-sch1). Read only; every statement is parameterized and bounded
 * (LIMIT), and none reads a stored file path (gov_source_bundles.stored_name) or a document's content.
 * Failure: a database error propagates to the route (500, logged). Each read carries a 15 s timeout.
 */
export type Q = <T>(sql: string, replacements: Record<string, unknown>) => Promise<T[]>;

const READ_TIMEOUT_MS = 15_000;

const defaultQ: Q = async <T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> => {
  const { sequelize } = await import('../../config/database');
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('gov project record read timed out'), { name: 'TimeoutError' })), READ_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return (await Promise.race([sequelize.query(sql, { replacements, type: QueryTypes.SELECT }), timeout])) as T[];
  } finally { if (timer) clearTimeout(timer); }
};

export function sqlRecordSource(q: Q = defaultQ): RecordSource {
  return {
    async qualification(projectId) {
      const r = await q<QualificationRow>(`SELECT g.canonical_opportunity_id AS key, p.name AS title, g.decision,
          g.requirements_json AS requirements, g.source_snapshot AS snapshot
        FROM gov_qualifications g JOIN delivery_projects p ON p.id = g.delivery_project_id
        WHERE g.delivery_project_id = :projectId AND g.status = 'active'
        ORDER BY g.version DESC LIMIT 1`, { projectId });
      return r[0] ?? null;
    },
    bundles: (key) => q<BundleRow>(`SELECT filename, byte_size, mime FROM gov_source_bundles
        WHERE qualification_key = :key ORDER BY created_at DESC LIMIT 200`, { key }),
    async extraction(key) {
      const r = await q<{ result_json: unknown }>(`SELECT result_json FROM gov_extraction_jobs
        WHERE qualification_key = :key AND status = 'completed' ORDER BY created_at DESC LIMIT 1`, { key });
      return r[0]?.result_json ?? null;
    },
    documents: (projectId) => q<DocumentRow>(`SELECT d.doc_key, d.title, d.status, d.admin_only,
          v.version, v.created_at AS version_at, v.passes, v.page_count,
          gr.gate AS gate_name, gr.status AS gate_status, COALESCE(gr.decided_at, gr.updated_at) AS gate_at
        FROM gov_proposal_documents d
        LEFT JOIN LATERAL (SELECT version, created_at, passes, page_count FROM gov_proposal_document_versions
          WHERE document_id = d.id ORDER BY version DESC LIMIT 1) v ON true
        LEFT JOIN LATERAL (SELECT gate, status, decided_at, updated_at FROM gov_proposal_gate_reviews
          WHERE document_id = d.id ORDER BY updated_at DESC LIMIT 1) gr ON true
        WHERE d.delivery_project_id = :projectId AND d.superseded = false
        ORDER BY d.order_index, d.doc_key LIMIT 200`, { projectId }),
    gaps: (projectId) => q<GapRow>(`SELECT doc_key, section_key, question, resolution, answer, resolved_at
        FROM gov_proposal_document_gaps WHERE delivery_project_id = :projectId ORDER BY created_at LIMIT 500`, { projectId }),
    members: (projectId) => q<MemberRow>(`SELECT i.display_name AS name, i.primary_email AS email, m.delivery_role AS role
        FROM delivery_project_members m JOIN platform_identities i ON i.id = m.platform_identity_id
        WHERE m.delivery_project_id = :projectId AND m.status = 'active' AND m.revoked_at IS NULL
        ORDER BY m.granted_at LIMIT 100`, { projectId }),
    progress: async (projectId) => (await import('./govProgressStore')).progressStore().progressRow(projectId), // GP4
    async submission(projectId) {
      const r = await q<SubmissionRow>(`SELECT status, outcome, exported_at, externally_submitted_at, acknowledged_at,
          outcome_note, outcome_recorded_at, close_date
        FROM gov_submission WHERE delivery_project_id = :projectId LIMIT 1`, { projectId });
      return r[0] ?? null;
    },
  };
}
