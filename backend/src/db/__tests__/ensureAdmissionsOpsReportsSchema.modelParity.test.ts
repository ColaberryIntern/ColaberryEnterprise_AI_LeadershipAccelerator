import fs from 'fs';
import path from 'path';
import { REPORTS_STATEMENTS } from '../ensureAdmissionsOpsReportsSchema';
import AdmissionsOpsReportRun from '../../models/AdmissionsOpsReportRun';

/** AO8.1 model and DDL parity for the report runs; columns written out literally. */
const COLUMNS = ['id', 'run_key', 'report', 'period_key', 'period_start', 'period_end', 'status', 'figures', 'built_by', 'built_at', 'approved_by', 'approved_at', 'created_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE');

describe('AO8.1 ensureAdmissionsOpsReportsSchema', () => {
  it('DDL, model and the literal list agree', () => {
    expect(cols(REPORTS_STATEMENTS[0]).sort()).toEqual([...COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsReportRun.getAttributes()).sort()).toEqual([...COLUMNS].sort());
  });
  it('is additive; one run per report and period', () => {
    expect(REPORTS_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(REPORTS_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_report_runs_key ON admissions_ops_report_runs (run_key)');
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsReportsSchema();');
  });
});
