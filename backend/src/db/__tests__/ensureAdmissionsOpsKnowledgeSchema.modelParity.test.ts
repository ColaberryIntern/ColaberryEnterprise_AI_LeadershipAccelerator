import fs from 'fs';
import path from 'path';
import { KNOWLEDGE_STATEMENTS } from '../ensureAdmissionsOpsKnowledgeSchema';
import AdmissionsOpsKnowledgeDocument from '../../models/AdmissionsOpsKnowledgeDocument';
import AdmissionsOpsSavedFinding from '../../models/AdmissionsOpsSavedFinding';

/** AO5.4 model and DDL parity for the knowledge documents and saved findings; columns written out literally. */
const DOC_COLUMNS = ['id', 'doc_key', 'kind', 'title', 'area', 'version', 'effective_on', 'status', 'body', 'channel', 'created_by', 'created_at'];
const FINDING_COLUMNS = ['id', 'finding_key', 'enterprise_ref', 'subject_label', 'conclusion', 'open_questions', 'created_by', 'created_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO5.4 ensureAdmissionsOpsKnowledgeSchema', () => {
  it('DDL, models and the literal lists agree', () => {
    expect(cols(KNOWLEDGE_STATEMENTS[0]).sort()).toEqual([...DOC_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsKnowledgeDocument.getAttributes()).sort()).toEqual([...DOC_COLUMNS].sort());
    expect(cols(KNOWLEDGE_STATEMENTS[2]).sort()).toEqual([...FINDING_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsSavedFinding.getAttributes()).sort()).toEqual([...FINDING_COLUMNS].sort());
  });
  it('is additive; a version is unique per document, a finding unique per key; effective dates are dates', () => {
    expect(KNOWLEDGE_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(KNOWLEDGE_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_knowledge_documents_version ON admissions_ops_knowledge_documents (doc_key, version)');
    expect(KNOWLEDGE_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_saved_findings_key ON admissions_ops_saved_findings (finding_key)');
    expect(KNOWLEDGE_STATEMENTS[0]).toMatch(/effective_on DATE NOT NULL/);
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsKnowledgeSchema();');
  });
});
