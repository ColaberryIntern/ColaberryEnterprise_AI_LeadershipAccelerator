/**
 * AO5.1 alerts on a real Postgres (scratch database): the unique index really makes a second run in the same Central
 * day add nothing, the run row is upserted (one per trigger and day), and a suppressed run leaves no alert.
 *
 * Runs in CI's integration tier (scripts/ci/runIntegrationSuites.js gives it its own database). Skipped without
 * DATABASE_URL. NEVER point it at production: it creates tables.
 */
import { QueryTypes } from 'sequelize';
import type { TriggerDef } from '../triggerTypes';

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[admissionsOps alerts.integration] SKIPPED: no DATABASE_URL. Not evidence that alerts are idempotent in Postgres.');
}

describeIfDb('AO5.1 alerts on a scratch Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let engine: typeof import('../alertEngine');
  const q = async <T extends object>(sql: string): Promise<T[]> => sequelize.query<T>(sql, { type: QueryTypes.SELECT });
  const SYSTEMS = [{ id: 'app_colaberry' as const, name: 'app.colaberry', connection: 'live' as const, status: 'ok' }, { id: 'paysimple' as const, name: 'PaySimple', connection: 'live' as const, status: 'ok' }];
  const NOW = new Date('2026-12-02T16:00:00.000Z');
  const def = (subjects: string[]): TriggerDef => ({ id: 'int_test', label: 'Int', section: 'payments', needs: ['app_colaberry', 'paysimple'],
    evaluate: async () => subjects.map((s) => ({ subject_kind: 'student' as const, subject_ref: s, subject_label: s, reason: `reason ${s}` })) });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    const db = (await q<{ d: string }>('SELECT current_database() AS d'))[0].d;
    if (/prod/i.test(db)) throw new Error(`Refusing to run against ${db}`);
    await sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    const { ensureAdmissionsOpsAlertsSchema } = await import('../../../../db/ensureAdmissionsOpsAlertsSchema');
    await ensureAdmissionsOpsAlertsSchema();
    await ensureAdmissionsOpsAlertsSchema(); // idempotent at boot
    engine = await import('../alertEngine');
  });
  afterAll(async () => { await sequelize.close(); });

  it('two runs in one Central day store each subject once, and one run row', async () => {
    const first = await engine.runTrigger(def(['e1', 'e2']), SYSTEMS, NOW);
    const second = await engine.runTrigger(def(['e1', 'e2', 'e3']), SYSTEMS, new Date(NOW.getTime() + 3600_000));
    expect(first.alerts_new).toBe(2);
    expect(second.alerts_new).toBe(1); // only the new subject
    const rows = await q<{ subject_ref: string; systems_checked: unknown }>("SELECT subject_ref, systems_checked FROM admissions_ops_alerts WHERE trigger = 'int_test' ORDER BY subject_ref");
    expect(rows.map((r) => r.subject_ref)).toEqual(['e1', 'e2', 'e3']);
    expect(rows[0].systems_checked).toEqual([{ system: 'app_colaberry', state: 'ok' }, { system: 'paysimple', state: 'ok' }]);
    const runs = await q<{ alerts_found: number }>("SELECT alerts_found FROM admissions_ops_alert_runs WHERE trigger = 'int_test'");
    expect(runs).toEqual([{ alerts_found: 3 }]);
  });

  it('a suppressed run writes no alert and records why', async () => {
    const down = SYSTEMS.map((s) => (s.id === 'paysimple' ? { ...s, status: 'down' } : s));
    const r = await engine.runTrigger({ ...def(['x1']), id: 'int_down' }, down, NOW);
    expect(r.outcome).toBe('suppressed');
    expect(await q("SELECT 1 FROM admissions_ops_alerts WHERE trigger = 'int_down'")).toEqual([]);
    expect(await q<{ outcome: string }>("SELECT outcome FROM admissions_ops_alert_runs WHERE trigger = 'int_down'")).toEqual([{ outcome: 'suppressed' }]);
  });
});
