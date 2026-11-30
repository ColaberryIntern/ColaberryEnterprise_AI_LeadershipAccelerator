import fs from 'fs';
import path from 'path';
import { BRIEFING_STATEMENTS } from '../ensureAdmissionsOpsBriefingSchema';
import AdmissionsOpsBriefing from '../../models/AdmissionsOpsBriefing';
import AdmissionsOpsSettingChange from '../../models/AdmissionsOpsSettingChange';

/** AO8.3 model and DDL parity for the briefings and the setting audit; columns written out literally. */
const BRIEFING_COLUMNS = ['id', 'brief_key', 'brief_day', 'recipient', 'body', 'created_at'];
const CHANGE_COLUMNS = ['id', 'setting', 'old_value', 'new_value', 'changed_by', 'changed_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO8.3 ensureAdmissionsOpsBriefingSchema', () => {
  it('DDL, models and the literal lists agree', () => {
    expect(cols(BRIEFING_STATEMENTS[0]).sort()).toEqual([...BRIEFING_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsBriefing.getAttributes()).sort()).toEqual([...BRIEFING_COLUMNS].sort());
    expect(cols(BRIEFING_STATEMENTS[2]).sort()).toEqual([...CHANGE_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsSettingChange.getAttributes()).sort()).toEqual([...CHANGE_COLUMNS].sort());
  });
  it('is additive; one briefing per day and recipient', () => {
    expect(BRIEFING_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(BRIEFING_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_briefings_key ON admissions_ops_briefings (brief_key)');
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsBriefingSchema();');
  });
});
