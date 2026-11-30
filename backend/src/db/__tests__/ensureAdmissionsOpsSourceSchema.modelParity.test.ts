import fs from 'fs';
import path from 'path';
import { SOURCE_SYNC_STATEMENTS } from '../ensureAdmissionsOpsSourceSchema';
import AdmissionsOpsSourceSyncState from '../../models/AdmissionsOpsSourceSyncState';

/** AO3.1 model and DDL parity for admissions_ops_source_sync_state; columns written out literally, compared both ways. */
const COLUMNS = ['system', 'connection', 'status', 'last_success_at', 'last_attempt_at', 'last_error_class', 'last_error', 'updated_at'];

describe('AO3.1 ensureAdmissionsOpsSourceSchema', () => {
  it('DDL, model and the literal list agree', () => {
    const ddl = [...SOURCE_SYNC_STATEMENTS[0].matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');
    expect(ddl.sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsSourceSyncState.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive and keyed one row per system', () => {
    expect(SOURCE_SYNC_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(SOURCE_SYNC_STATEMENTS[0]).toMatch(/CREATE TABLE IF NOT EXISTS admissions_ops_source_sync_state/);
    expect(SOURCE_SYNC_STATEMENTS[0]).toMatch(/system VARCHAR\(32\) PRIMARY KEY/);
  });
  it('is awaited at boot through the workspace boot module', () => {
    const boot = fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8');
    expect(boot).toContain('await ensureAdmissionsOpsSourceSchema();');
  });
});
