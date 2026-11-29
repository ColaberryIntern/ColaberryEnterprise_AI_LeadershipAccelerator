import fs from 'fs';
import path from 'path';
import { ALERT_STATEMENTS } from '../ensureAdmissionsOpsAlertsSchema';
import AdmissionsOpsAlert from '../../models/AdmissionsOpsAlert';
import AdmissionsOpsAlertRun from '../../models/AdmissionsOpsAlertRun';

/** AO5.1 model and DDL parity for admissions_ops_alerts and admissions_ops_alert_runs; columns written out literally. */
const ALERT_COLUMNS = ['id', 'trigger', 'section', 'subject_kind', 'subject_ref', 'subject_label', 'alert_day', 'reason', 'systems_checked', 'status', 'assignee', 'created_at'];
const RUN_COLUMNS = ['trigger', 'run_day', 'outcome', 'detail', 'systems_checked', 'alerts_found', 'ran_at'];
const cols = (sql: string) => [...sql.matchAll(/^\s+([a-z_]+)\s+[A-Z]/gm)].map((m) => m[1]).filter((c) => c !== 'CREATE' && c !== 'PRIMARY');

describe('AO5.1 ensureAdmissionsOpsAlertsSchema', () => {
  it('DDL, models and the literal lists agree', () => {
    expect(cols(ALERT_STATEMENTS[0]).sort()).toEqual([...ALERT_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsAlert.getAttributes()).sort()).toEqual([...ALERT_COLUMNS].sort());
    expect(cols(ALERT_STATEMENTS[3]).sort()).toEqual([...RUN_COLUMNS].sort());
    expect(Object.keys(AdmissionsOpsAlertRun.getAttributes()).sort()).toEqual([...RUN_COLUMNS].sort());
  });
  it('is additive; alerts are unique per (trigger, subject, day) and runs per (trigger, day)', () => {
    expect(ALERT_STATEMENTS.join('\n')).not.toMatch(/ALTER TABLE|DROP TABLE/);
    expect(ALERT_STATEMENTS).toContain('CREATE UNIQUE INDEX IF NOT EXISTS admissions_ops_alerts_unique ON admissions_ops_alerts (trigger, subject_ref, alert_day)');
    expect(ALERT_STATEMENTS[3]).toContain('PRIMARY KEY (trigger, run_day)');
  });
  it('is awaited at boot', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'boot', 'admissionsOpsBoot.ts'), 'utf8')).toContain('await ensureAdmissionsOpsAlertsSchema();');
  });
});
