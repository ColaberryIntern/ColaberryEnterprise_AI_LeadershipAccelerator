import fs from 'fs';
import path from 'path';
import { COMPLIANCE_STATEMENTS } from '../ensureAdmissionsOpsComplianceSchema';
import AdmissionsOpsAgencyRequest from '../../models/AdmissionsOpsAgencyRequest';
import AdmissionsOpsComplianceDocument from '../../models/AdmissionsOpsComplianceDocument';

/** AO7.3 model and DDL parity for the agency requests and compliance documents; columns written out literally. */
const REQUEST_COLUMNS = ['id', 'request_key', 'agency', 'enrollment_id', 'subject_label', 'asked', 'received_on', 'due_on', 'status', 'created_by', 'updated_by', 'created_at', 'updated_at'];
const DOC_COLUMNS = ['id', 'doc_key', 'enrollment_id', 'kind', 'period', 'state', 'note', 'updated_by', 'created_at', 'updated_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO7.3 ensureAdmissionsOpsComplianceSchema', () => {
  it('DDL, models and the literal lists agree', () => {
    expect(cols(COMPLIANCE_STATEMENTS[0]).sort()).toEqual([...REQUEST_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsAgencyRequest.getAttributes()).sort()).toEqual([...REQUEST_COLUMNS].sort());
    expect(cols(COMPLIANCE_STATEMENTS[3]).sort()).toEqual([...DOC_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsComplianceDocument.getAttributes()).sort()).toEqual([...DOC_COLUMNS].sort());
  });
  it('is additive; one row per request and per document; deadlines are dates', () => {
    expect(COMPLIANCE_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(COMPLIANCE_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_agency_requests_key ON admissions_ops_agency_requests (request_key)');
    expect(COMPLIANCE_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_compliance_documents_key ON admissions_ops_compliance_documents (doc_key)');
    expect(COMPLIANCE_STATEMENTS[0]).toMatch(/due_on DATE NOT NULL/);
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsComplianceSchema();');
  });
});
