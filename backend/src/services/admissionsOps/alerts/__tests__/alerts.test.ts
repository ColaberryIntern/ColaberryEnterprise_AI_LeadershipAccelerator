// AO5.1 alerts: each trigger's rule (happy and negative), the engine's gate, suppression and idempotency.
// The two tables are faked in memory with the same uniqueness the database enforces.
const alertRows: Array<Record<string, unknown>> = [];
const runRows = new Map<string, Record<string, unknown>>();
jest.mock('../../../../models/AdmissionsOpsAlert', () => ({
  __esModule: true,
  default: {
    count: jest.fn(async ({ where }: { where: { trigger: string; alert_day: string } }) => alertRows.filter((r) => r.trigger === where.trigger && r.alert_day === where.alert_day).length),
    bulkCreate: jest.fn(async (rows: Array<Record<string, unknown>>, opts: { ignoreDuplicates?: boolean }) => {
      for (const r of rows) {
        const dup = alertRows.some((x) => x.trigger === r.trigger && x.subject_ref === r.subject_ref && x.alert_day === r.alert_day);
        if (dup && !opts?.ignoreDuplicates) throw new Error('unique violation');
        if (!dup) alertRows.push(r);
      }
    }),
  },
}));
jest.mock('../../../../models/AdmissionsOpsAlertRun', () => ({
  __esModule: true,
  default: { upsert: jest.fn(async (r: Record<string, unknown>) => { runRows.set(`${r.trigger}|${r.run_day}`, r); }) },
}));
const mockSystems = jest.fn();
const mockCheckNow = jest.fn();
const mockThresholds = jest.fn();
jest.mock('../thresholds', () => ({ ...jest.requireActual('../thresholds'), readThresholds: () => mockThresholds() }));
jest.mock('../../sources/freshnessService', () => ({ readSystems: (...a: unknown[]) => mockSystems(...a), checkNow: (...a: unknown[]) => mockCheckNow(...a) }));
const mockQ = { paid: jest.fn(), unpaid: jest.fn(), fail: jest.fn(), activity: jest.fn(), renew: jest.fn() };
jest.mock('../triggerQueries', () => ({
  readPaidNotActivated: (...a: unknown[]) => mockQ.paid(...a), readRegisteredUnpaid: (...a: unknown[]) => mockQ.unpaid(...a),
  readPaymentFailures: (...a: unknown[]) => mockQ.fail(...a), readActivity: (...a: unknown[]) => mockQ.activity(...a),
  readRenewals: (...a: unknown[]) => mockQ.renew(...a),
}));

import { centralDay, gate, runAllTriggers, runTrigger } from '../alertEngine';
import { TRIGGERS, inactive, paidNotActivated, paymentFailures, registeredUnpaid, renewals } from '../triggers';
import { SourceError, type SystemId } from '../../sources/sourceTypes';
import type { TriggerDef } from '../triggerTypes';

const NOW = new Date('2026-12-02T16:00:00.000Z'); // 10:00 Central
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const ahead = (d: number) => new Date(NOW.getTime() + d * DAY).toISOString();
const sys = (id: string, connection: 'live' | 'fixture', status = connection === 'live' ? 'ok' : 'not_connected') => ({ id: id as SystemId, name: id.toUpperCase(), connection, status });
// The production shape today: three live systems, five not connected.
const PROD = [sys('app_colaberry', 'live'), sys('ghl', 'live'), sys('paysimple', 'live'), sys('tfc', 'fixture'), sys('zendesk', 'fixture'), sys('gmail', 'fixture'), sys('sheets', 'fixture'), sys('retool', 'fixture')];

beforeEach(() => {
  alertRows.length = 0; runRows.clear(); jest.clearAllMocks();
  mockSystems.mockResolvedValue(PROD.map((s) => ({ ...s, record_for: '', synced_at: null })));
  mockCheckNow.mockImplementation(() => mockSystems());
  mockThresholds.mockResolvedValue(jest.requireActual('../thresholds').DEFAULT_THRESHOLDS);
  mockQ.paid.mockResolvedValue([]); mockQ.unpaid.mockResolvedValue({ n: 0, oldest: null }); mockQ.fail.mockResolvedValue([]);
  mockQ.activity.mockResolvedValue([]); mockQ.renew.mockResolvedValue([]);
});

describe('AO5.1 trigger rules (pure)', () => {
  it('paid but not activated: names what is missing; nothing for an empty read', () => {
    expect(paidNotActivated([{ id: 'e1', full_name: 'A B', portal_enabled: false, has_cohort: false }, { id: 'e2', full_name: ' ', portal_enabled: true, has_cohort: false }]))
      .toEqual([
        { subject_kind: 'student', subject_ref: 'e1', subject_label: 'A B', reason: 'Paid, but portal access is off and no cohort is assigned.' },
        { subject_kind: 'student', subject_ref: 'e2', subject_label: 'Unnamed student', reason: 'Paid, but no cohort is assigned.' },
      ]);
    expect(paidNotActivated([])).toEqual([]);
  });
  it('registered but unpaid: one group alert with the count; none at zero', () => {
    expect(registeredUnpaid({ n: 14, oldest: ago(20) }, 30)).toEqual([{ subject_kind: 'group', subject_ref: 'group:registered_unpaid', subject_label: '14 registrants not paid',
      reason: `14 people registered in the last 30 days and have not paid. The oldest registered on ${centralDay(new Date(ago(20)))}.` }]);
    expect(registeredUnpaid({ n: 0, oldest: null }, 30)).toEqual([]);
  });
  it('payment failure: one alert per student, the past-due subscription wins', () => {
    const r = paymentFailures([{ id: 'e1', full_name: 'A', plan: null, source: 'enrollment' }, { id: 'e1', full_name: 'A', plan: 'monthly', source: 'subscription' }, { id: 'e2', full_name: 'B', plan: null, source: 'enrollment' }]);
    expect(r.map((x) => [x.subject_ref, x.reason])).toEqual([['e1', 'Recurring monthly payment is past due in PaySimple.'], ['e2', 'The enrollment payment failed.']]);
    expect(paymentFailures([])).toEqual([]);
  });
  it('inactivity: 7 to 29 days without a completed card is one alert each; 30+ days is one group alert; a recent completed card is not an alert', () => {
    const r = inactive([
      { id: 'old', full_name: 'Old', since: ago(60), last_card: ago(9) },
      { id: 'never', full_name: 'Never', since: ago(20), last_card: null },
      { id: 'recent', full_name: 'Recent', since: ago(60), last_card: ago(2) },
      { id: 'edge', full_name: 'Edge', since: ago(60), last_card: ago(6.9) },
      { id: 'gone1', full_name: 'Gone', since: ago(300), last_card: ago(45) },
      { id: 'gone2', full_name: 'Gone too', since: ago(200), last_card: null },
    ], NOW);
    expect(r.map((x) => x.subject_ref)).toEqual(['old', 'never', 'group:idle_30_days']);
    expect(r[2]).toMatchObject({ subject_kind: 'group', subject_label: '2 paid students idle 30+ days' });
    expect(inactive([], NOW)).toEqual([]);
    expect(r[0].reason).toBe(`No lesson card completed in 9 days (last on ${centralDay(new Date(ago(9)))}).`);
    expect(r[1].reason).toBe('No lesson card completed since enrolling 20 days ago.');
    expect(r[2].reason).toBe('2 paid, active students have not completed a lesson card for 30 days or more.');
  });
  it('inactivity: a page visit alone no longer keeps a student off the list (only last_card is read)', () => {
    // A row still carrying a fresh navigation timestamp (an older reader's shape) must be judged on its card alone.
    const browsing = { id: 'b', full_name: 'Browsing', since: ago(60), last_card: ago(12), last_nav: ago(1) };
    expect(inactive([browsing] as never, NOW).map((x) => x.subject_ref)).toEqual(['b']);
  });
  it('upcoming renewal: annual within 14 days; monthly only without autopay within 7', () => {
    const r = renewals([
      { id: 'a', full_name: 'A', plan: 'annual', current_period_end: ahead(10), autopay: true },
      { id: 'm-auto', full_name: 'M', plan: 'monthly', current_period_end: ahead(3), autopay: true },
      { id: 'm-manual', full_name: 'N', plan: 'monthly', current_period_end: ahead(3), autopay: false },
      { id: 'm-later', full_name: 'O', plan: 'monthly', current_period_end: ahead(10), autopay: false },
    ], NOW);
    expect(r.map((x) => x.subject_ref)).toEqual(['a', 'm-manual']);
    expect(r[1].reason).toMatch(/with no autopay: someone has to collect it\.$/);
  });
  it('the Central day: 03:00 UTC is still the previous day in Chicago', () => {
    expect(centralDay(new Date('2026-12-03T03:00:00.000Z'))).toBe('2026-12-02');
    expect(centralDay(new Date('2026-12-03T07:00:00.000Z'))).toBe('2026-12-03');
  });
});

describe('AO5.1 the engine', () => {
  const live = (over: Partial<TriggerDef> = {}): TriggerDef => ({ id: 't', label: 'T', section: 'admissions', needs: ['app_colaberry', 'paysimple'],
    evaluate: async () => [{ subject_kind: 'student', subject_ref: 'e1', subject_label: 'A', reason: 'r' }], ...over });

  it('each alert lists the systems checked; the run row says ok with the count', async () => {
    const r = await runTrigger(live(), PROD, NOW);
    expect(r).toMatchObject({ outcome: 'ok', alerts_found: 1, alerts_new: 1 });
    expect(alertRows[0]).toMatchObject({ alert_day: '2026-12-02', section: 'admissions', systems_checked: [{ system: 'app_colaberry', state: 'ok' }, { system: 'paysimple', state: 'ok' }] });
    expect(runRows.get('t|2026-12-02')).toMatchObject({ outcome: 'ok', alerts_found: 1 });
  });
  it('idempotent: running twice in a day adds no alert', async () => {
    await runTrigger(live(), PROD, NOW);
    const second = await runTrigger(live(), PROD, new Date(NOW.getTime() + 3600_000));
    expect(second).toMatchObject({ alerts_found: 1, alerts_new: 0 });
    expect(alertRows).toHaveLength(1);
    expect(runRows.size).toBe(1); // the run row is upserted, not appended
    await runTrigger(live(), PROD, new Date(NOW.getTime() + DAY)); // the next Central day is a new alert
    expect(alertRows).toHaveLength(2);
  });
  it('a down source suppresses its trigger and says so: nothing evaluated, no alert', async () => {
    const evaluate = jest.fn();
    const r = await runTrigger(live({ evaluate }), PROD.map((s) => (s.id === 'paysimple' ? { ...s, status: 'down' } : s)), NOW);
    expect(r).toEqual({ trigger: 't', outcome: 'suppressed', detail: 'PAYSIMPLE did not answer, so this was not checked', alerts_found: 0, alerts_new: 0 });
    expect(evaluate).not.toHaveBeenCalled();
    expect(alertRows).toHaveLength(0);
    expect(runRows.get('t|2026-12-02')).toMatchObject({ outcome: 'suppressed', systems_checked: [{ system: 'app_colaberry', state: 'ok' }, { system: 'paysimple', state: 'down' }] });
  });
  it('a source failing mid-read suppresses too, with its error class, and is logged', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await runTrigger(live({ evaluate: async () => { throw new SourceError('TimeoutError', 'slow', 'paysimple'); } }), PROD, NOW);
    expect(r).toMatchObject({ outcome: 'suppressed', detail: 'PAYSIMPLE failed (TimeoutError), so this was not checked' });
    expect(String(warn.mock.calls[0][0])).toContain('admissions_ops_trigger_suppressed');
    warn.mockRestore();
  });
  it('gate: a stale source is still checked but recorded as stale, never as ok', () => {
    expect(gate(['ghl'], PROD.map((s) => (s.id === 'ghl' ? { ...s, status: 'stale' } : s)))).toEqual({ outcome: 'ok', checked: [{ system: 'ghl', state: 'stale' }] });
  });
  it('gate: not connected beats down; an unknown system counts as not connected', () => {
    expect(gate(['tfc', 'app_colaberry'], PROD)).toMatchObject({ outcome: 'needs_system', detail: 'needs TFC' });
    expect(gate(['nosuch' as never], PROD)).toMatchObject({ outcome: 'needs_system' });
  });
});

describe('AO5.1 every blueprint trigger, against the production shape', () => {
  it('the five live triggers run; the rest say exactly what they need; nothing unconnected is evaluated', async () => {
    mockQ.paid.mockResolvedValue([{ id: 'e1', full_name: 'A', portal_enabled: false, has_cohort: true }]);
    const results = await runAllTriggers(TRIGGERS, NOW);
    const by = Object.fromEntries(results.map((r) => [r.trigger, `${r.outcome}${r.detail ? `: ${r.detail}` : ''}`]));
    expect(by).toEqual({
      paid_not_activated: 'ok', registered_unpaid: 'ok', payment_failure: 'ok', inactivity: 'ok', upcoming_renewal: 'ok',
      crm_revenue_mismatch: 'needs_system: needs GHL opportunity data (pipelines), which nothing reads yet',
      target_behind: 'needs_system: needs an enrollment target, which the targets table (AO5.2) will hold',
      cancelled_contract_active: 'needs_system: needs TFC', formal_dispute: 'needs_system: needs TFC', overdue_ticket: 'needs_system: needs ZENDESK',
      unanswered_email: 'needs_system: needs GMAIL', workforce_deadline: 'needs_system: needs SHEETS',
    });
    expect(alertRows.map((r) => r.trigger)).toEqual(['paid_not_activated']);
    expect(runRows.size).toBe(TRIGGERS.length);
  });
  it('trigger ids are unique and every one is registered once', () => {
    expect(new Set(TRIGGERS.map((t) => t.id)).size).toBe(TRIGGERS.length);
    expect(TRIGGERS).toHaveLength(12);
  });
});

describe('a run is stamped with the sources as checked at run time, not a stale stored state', () => {
  it('waits for a fresh check: stored says stale, the check says ok, the alerts are stamped ok', async () => {
    mockSystems.mockResolvedValue(PROD.map((s) => ({ ...s, status: s.connection === 'live' ? 'stale' : s.status, record_for: '', synced_at: null })));
    mockCheckNow.mockResolvedValue(PROD.map((s) => ({ ...s, record_for: '', synced_at: null })));
    mockQ.paid.mockResolvedValue([{ id: 'e1', full_name: 'A', portal_enabled: false, has_cohort: true }]);
    await runAllTriggers(TRIGGERS, NOW);
    expect(mockCheckNow).toHaveBeenCalledTimes(1);
    const states = [...runRows.values()].flatMap((r) => ((r as { systems_checked?: Array<{ state: string }> }).systems_checked ?? []).map((c) => c.state));
    expect(states.length).toBeGreaterThan(0);
    expect(states).not.toContain('stale');
  });
  it('a failed check falls back to the stored state and logs it; the run still completes', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockCheckNow.mockRejectedValue(Object.assign(new Error('x'), { name: 'TimeoutError' }));
    const results = await runAllTriggers(TRIGGERS, NOW);
    expect(results).toHaveLength(TRIGGERS.length);
    expect(mockSystems).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('admissions_ops_alerts_source_check_failed'));
    warn.mockRestore();
  });
});

describe('AO8.3 thresholds set in Setup change what fires', () => {
  const T = jest.requireActual('../thresholds').DEFAULT_THRESHOLDS;
  it('a student idle 8 days alerts at the default 7 and not at 10; renewals follow the windows', () => {
    const row = { id: 's1', full_name: 'A', last_card: new Date(NOW.getTime() - 8 * 86_400_000).toISOString(), since: null };
    expect(inactive([row] as never, NOW)).toHaveLength(1);
    expect(inactive([row] as never, NOW, { ...T, inactive_days: 10 })).toHaveLength(0);
    const r = { id: 'r1', full_name: 'B', plan: 'annual', autopay: true, current_period_end: new Date(NOW.getTime() + 20 * 86_400_000).toISOString() };
    expect(renewals([r] as never, NOW)).toHaveLength(0);
    expect(renewals([r] as never, NOW, { ...T, renewal_annual_days: 30 })).toHaveLength(1);
  });
  it('a run uses the thresholds in force', async () => {
    mockThresholds.mockResolvedValue({ ...T, inactive_days: 10 });
    await runAllTriggers(TRIGGERS, NOW);
    expect(mockThresholds).toHaveBeenCalledTimes(1);
  });
});
