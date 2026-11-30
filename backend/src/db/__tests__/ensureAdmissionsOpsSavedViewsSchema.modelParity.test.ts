import fs from 'fs';
import path from 'path';
import { SAVED_VIEW_STATEMENTS } from '../ensureAdmissionsOpsSavedViewsSchema';
import AdmissionsOpsSavedView from '../../models/AdmissionsOpsSavedView';

/** AO4.1 model and DDL parity for admissions_ops_saved_views; columns written out literally, compared both ways. */
const COLUMNS = ['id', 'owner', 'screen', 'name', 'filters', 'created_at', 'updated_at'];

describe('AO4.1 ensureAdmissionsOpsSavedViewsSchema', () => {
  it('DDL, model and the literal list agree', () => {
    const ddl = [...SAVED_VIEW_STATEMENTS[0].matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');
    expect(ddl.sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsSavedView.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive and unique on (owner, screen, name), so saving a name twice keeps one view', () => {
    expect(SAVED_VIEW_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(SAVED_VIEW_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_saved_views_unique ON admissions_ops_saved_views (owner, screen, name)');
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsSavedViewsSchema();');
  });
});
