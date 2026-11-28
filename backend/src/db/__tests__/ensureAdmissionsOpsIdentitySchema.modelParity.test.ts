import fs from 'fs';
import path from 'path';
import { IDENTITY_STATEMENTS } from '../ensureAdmissionsOpsIdentitySchema';
import AdmissionsOpsIdentityLink from '../../models/AdmissionsOpsIdentityLink';

/** AO3.3 model and DDL parity for admissions_ops_identity_links; columns written out literally, compared both ways. */
const COLUMNS = ['id', 'enterprise_ref', 'system', 'system_id', 'match_method', 'confidence', 'status', 'reason', 'decided_by', 'decided_at', 'created_at'];

describe('AO3.3 ensureAdmissionsOpsIdentitySchema', () => {
  it('DDL, model and the literal list agree', () => {
    const ddl = [...IDENTITY_STATEMENTS[0].matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');
    expect(ddl.sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsIdentityLink.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive and unique on (enterprise_ref, system, system_id), so re-running inserts nothing twice', () => {
    expect(IDENTITY_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(IDENTITY_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_identity_links_unique ON admissions_ops_identity_links (enterprise_ref, system, system_id)');
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsIdentitySchema();');
  });
});
