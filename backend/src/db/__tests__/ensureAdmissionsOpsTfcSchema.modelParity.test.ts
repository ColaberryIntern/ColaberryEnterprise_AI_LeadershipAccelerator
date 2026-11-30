import fs from 'fs';
import path from 'path';
import { TFC_STATEMENTS } from '../ensureAdmissionsOpsTfcSchema';
import AdmissionsOpsTfcSnapshot from '../../models/AdmissionsOpsTfcSnapshot';

/** AO6.4 model and DDL parity for the TFC snapshots; columns written out literally. */
const COLUMNS = ['id', 'content_hash', 'file_name', 'as_of', 'row_count', 'rows', 'uploaded_by', 'created_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO6.4 ensureAdmissionsOpsTfcSchema', () => {
  it('DDL, model and the literal list agree', () => {
    expect(cols(TFC_STATEMENTS[0]).sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsTfcSnapshot.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive; one snapshot per file content; the export date is a date', () => {
    expect(TFC_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(TFC_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_tfc_snapshots_hash ON admissions_ops_tfc_snapshots (content_hash)');
    expect(TFC_STATEMENTS[0]).toMatch(/as_of DATE NOT NULL/);
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsTfcSchema();');
  });
});
