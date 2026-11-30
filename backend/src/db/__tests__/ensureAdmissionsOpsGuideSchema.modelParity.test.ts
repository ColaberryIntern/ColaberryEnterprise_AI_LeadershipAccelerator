import fs from 'fs';
import path from 'path';
import { GUIDE_STATEMENTS } from '../ensureAdmissionsOpsGuideSchema';
import AdmissionsOpsAgentMode from '../../models/AdmissionsOpsAgentMode';

/** AO9.1 model and DDL parity for the agent modes; columns written out literally. */
const COLUMNS = ['person', 'mode', 'run', 'set_by', 'updated_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO9.1 ensureAdmissionsOpsGuideSchema', () => {
  it('DDL, model and the literal list agree; one row per person', () => {
    expect(cols(GUIDE_STATEMENTS[0]).sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsAgentMode.getAttributes()).sort()).toEqual([...COLUMNS].sort());
    expect(GUIDE_STATEMENTS[0]).toMatch(/person VARCHAR\(160\) PRIMARY KEY/);
    expect(GUIDE_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
  });
  it('is awaited at boot, and Guide is registered at boot', () => {
    const boot = fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8');
    expect(boot).toContain('await ensureAdmissionsOpsGuideSchema();');
    expect(boot).toContain('registerGuide();');
  });
});
