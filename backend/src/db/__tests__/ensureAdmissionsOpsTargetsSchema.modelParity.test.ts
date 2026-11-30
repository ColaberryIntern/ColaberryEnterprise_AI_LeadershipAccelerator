import fs from 'fs';
import path from 'path';
import { TARGET_STATEMENTS } from '../ensureAdmissionsOpsTargetsSchema';
import AdmissionsOpsTarget from '../../models/AdmissionsOpsTarget';

/** AO5.2 model and DDL parity for admissions_ops_targets; columns written out literally, compared both ways. */
const COLUMNS = ['id', 'label', 'target', 'starts_on', 'ends_on', 'assumed_rate', 'set_by', 'set_at', 'note'];

describe('AO5.2 ensureAdmissionsOpsTargetsSchema', () => {
  it('DDL, model and the literal list agree', () => {
    const ddl = [...TARGET_STATEMENTS[0].matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');
    expect(ddl.sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsTarget.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive and records who set each target and when', () => {
    expect(TARGET_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(TARGET_STATEMENTS[0]).toMatch(/set_by VARCHAR\(128\) NOT NULL/);
    expect(TARGET_STATEMENTS[0]).toMatch(/set_at TIMESTAMPTZ NOT NULL DEFAULT NOW\(\)/);
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsTargetsSchema();');
  });
});
