// AO5.2 Today on live data: the environment switch, the live assembly from alerts, targets and counts, target rules.
const mockAlerts = jest.fn();
const mockRuns = jest.fn();
const mockTargetFind = jest.fn();
jest.mock('../../../../models/AdmissionsOpsAlert', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockAlerts(...a) } }));
jest.mock('../../../../models/AdmissionsOpsAlertRun', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockRuns(...a) } }));
jest.mock('../../../../models/AdmissionsOpsTarget', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => mockTargetFind(...a), findAll: jest.fn(async () => []), create: jest.fn() } }));
const mockSystems = jest.fn();
jest.mock('../../sources/freshnessService', () => ({ readSystems: (...a: unknown[]) => mockSystems(...a) }));
const mockFunnel = jest.fn();
jest.mock('../funnel', () => ({ readFunnel: (...a: unknown[]) => mockFunnel(...a) }));

import { assembleToday, daysLeft, toQueueItem, triggerChecks, type AlertIn } from '../todayLive';
import { getTodayPayload, todaySource } from '../todaySource';
import { mayEditTargets, targetInput } from '../targets';
import { TodayPayload } from '../../todaySchema';
import { TRIGGERS } from '../../alerts/triggers';

const NOW = new Date('2026-12-02T16:00:00.000Z');
const SYNC_APP = '2026-12-02T15:55:00.000Z';
const SYNC_PS = '2026-12-02T15:10:00.000Z';
const SYSTEMS = [
  { id: 'app_colaberry', name: 'app.colaberry', record_for: 'x', status: 'ok', synced_at: SYNC_APP },
  { id: 'paysimple', name: 'PaySimple', record_for: 'x', status: 'down', synced_at: SYNC_PS },
  { id: 'ghl', name: 'GHL', record_for: 'x', status: 'ok', synced_at: SYNC_APP },
  ...['retool', 'tfc', 'gmail', 'zendesk', 'sheets'].map((id) => ({ id, name: id, record_for: 'x', status: 'not_connected', synced_at: null })),
] as const;
const alert = (over: Partial<AlertIn> = {}): AlertIn => ({ id: 'a1', trigger: 'payment_failure', section: 'payments', subject_kind: 'student', subject_ref: 'e1', subject_label: 'Dana',
  reason: 'Recurring monthly payment is past due in PaySimple.', systems_checked: [{ system: 'app_colaberry' }, { system: 'paysimple' }], ...over });
const TARGET = { id: 't1', label: 'December cohort', target: 150, starts_on: '2026-12-01', ends_on: '2026-12-31', assumed_rate: 0.08, set_by: 'ali@colaberry.com', set_at: '2026-11-30T15:00:00.000Z', note: null };
const FUNNEL = { registrations: 40, confirmed_paid: 12, activated: 10, engaged: 7 };
const plain = <T,>(x: T) => ({ get: () => x });

beforeEach(() => {
  jest.clearAllMocks();
  mockSystems.mockResolvedValue(SYSTEMS.map((s) => ({ ...s, connection: s.status === 'not_connected' ? 'fixture' : 'live' })));
  mockAlerts.mockResolvedValue([plain(alert())]);
  mockRuns.mockResolvedValue(TRIGGERS.map((t) => plain({ trigger: t.id, outcome: 'ok', detail: null, ran_at: '2026-12-02T15:15:00.000Z' })));
  mockTargetFind.mockResolvedValue({ ...TARGET, set_at: new Date(TARGET.set_at) });
  mockFunnel.mockResolvedValue(FUNNEL);
});

describe('AO5.2 the environment switch: production never serves the fixture', () => {
  it.each([
    [{ NODE_ENV: 'production' }, 'live'],
    [{ NODE_ENV: 'production', ADMISSIONS_OPS_TODAY_LIVE: 'false' }, 'live'],
    [{ NODE_ENV: 'production', ADMISSIONS_OPS_TODAY_LIVE: 'sample' }, 'live'],
    [{ NODE_ENV: 'development' }, 'sample'],
    [{ NODE_ENV: 'test' }, 'sample'],
    [{}, 'sample'],
    [{ NODE_ENV: 'development', ADMISSIONS_OPS_TODAY_LIVE: 'true' }, 'live'],
  ] as const)('%j -> %s', (env, want) => { expect(todaySource(env)).toBe(want); });

  it('in production the payload is live and passes the contract; elsewhere it is the labelled sample', async () => {
    const prod = await getTodayPayload(NOW, { NODE_ENV: 'production' });
    expect(prod.sample).toBe(false);
    expect(TodayPayload.safeParse(prod).success).toBe(true);
    expect(mockAlerts).toHaveBeenCalled();
    const dev = await getTodayPayload(NOW, { NODE_ENV: 'development' });
    expect(dev.sample).toBe(true);
    expect(TodayPayload.safeParse(dev).success).toBe(true);
  });
});

describe('AO5.2 the live assembly', () => {
  it('a queue item is the alert: its reason, its own systems, the oldest sync, and down systems flagged', () => {
    const q = toQueueItem(alert(), SYSTEMS as never)!;
    expect(q).toMatchObject({ id: 'a1', trigger: 'Recurring payment failure', why: 'Recurring monthly payment is past due in PaySimple.', subject: { kind: 'student', ref: 'e1' },
      systems_checked: ['app_colaberry', 'paysimple'], pulled_at: SYNC_PS, down_systems: ['paysimple'], approval: 'needs_approval', when: 'today' });
  });
  it('a group alert has no student ref and needs a bulk approval; a row that breaks the contract is skipped', () => {
    expect(toQueueItem(alert({ trigger: 'registered_unpaid', section: 'admissions', subject_kind: 'group', subject_ref: 'group:registered_unpaid' }), SYSTEMS as never))
      .toMatchObject({ subject: { kind: 'group', ref: null }, approval: 'bulk_needs_approval' });
    expect(toQueueItem(alert({ systems_checked: [{ system: 'nowhere' }] }), SYSTEMS as never)).toBeNull();
    expect(toQueueItem(alert({ section: 'nowhere' }), SYSTEMS as never)).toBeNull();
  });
  it('checks list what was not checked today and why; a trigger with no run today says so', () => {
    const c = triggerChecks([{ trigger: 'payment_failure', outcome: 'suppressed', detail: 'PaySimple did not answer', ran_at: NOW }, { trigger: 'inactivity', outcome: 'ok', detail: null, ran_at: NOW },
      { trigger: 'formal_dispute', outcome: 'needs_system', detail: 'needs TFC portal', ran_at: NOW }]);
    expect(c.find((x) => x.trigger === 'payment_failure')).toEqual({ trigger: 'payment_failure', label: 'Recurring payment failure', outcome: 'suppressed', detail: 'PaySimple did not answer' });
    expect(c.find((x) => x.trigger === 'formal_dispute')?.outcome).toBe('needs_system');
    expect(c.find((x) => x.trigger === 'inactivity')).toBeUndefined();
    expect(c.find((x) => x.trigger === 'paid_not_activated')).toMatchObject({ outcome: 'not_run', detail: 'has not run yet today' });
  });
  it('the target uses confirmed paid from the period counts, the days left inclusive, and says who set it', () => {
    const p = assembleToday({ now: NOW, alerts: [alert()], runs: [{ trigger: 'x', outcome: 'ok', detail: null, ran_at: NOW }], systems: SYSTEMS as never, target: TARGET, funnel: FUNNEL });
    expect(p.target).toMatchObject({ target: 150, confirmed_paid: 12, days_left: 30, remaining: 138, daily_required: 5, prospects_needed: 1725, source: 'app_colaberry',
      period_label: 'December cohort', ends_on: '2026-12-31', set_by: 'ali@colaberry.com' });
    expect(p.funnel).toMatchObject({ registrations: 40, confirmed_paid: 12, activated: 10, engaged: 7 }); // four separate counts
    expect(p.sections.find((s) => s.id === 'payments')?.count).toBe(1);
  });
  it('no target set: target and counts are null, never invented; before the first run the headline says so', () => {
    const p = assembleToday({ now: NOW, alerts: [], runs: [], systems: SYSTEMS as never, target: null, funnel: null });
    expect(p).toMatchObject({ sample: false, target: null, funnel: null, alerts_checked_at: null, briefing: { headline: 'The alert check has not run yet today.' } });
    expect(TodayPayload.safeParse(p).success).toBe(true);
  });
  it('daysLeft counts the last day and never goes below 1', () => {
    expect(daysLeft('2026-12-02', '2026-12-31')).toBe(30);
    expect(daysLeft('2026-12-31', '2026-12-31')).toBe(1);
    expect(daysLeft('2027-01-02', '2026-12-31')).toBe(1);
  });
  it('reads only today\'s open alerts and today\'s runs (Central day)', async () => {
    await getTodayPayload(NOW, { NODE_ENV: 'production' });
    expect(mockAlerts.mock.calls[0][0].where).toEqual({ alert_day: '2026-12-02', status: 'open' });
    expect(mockRuns.mock.calls[0][0].where).toEqual({ run_day: '2026-12-02' });
  });
});

describe('AO5.2 targets: validation and who may set one', () => {
  const ok = { label: 'December cohort', target: 150, starts_on: '2026-12-01', ends_on: '2026-12-31', assumed_rate: 0.08 };
  const v = (x: Record<string, unknown>) => targetInput('2026-12-02').safeParse(x);
  it('a good target passes, including the smallest storable rate', () => { expect(v(ok).success).toBe(true); expect(v({ ...ok, assumed_rate: 0.0001 }).success).toBe(true); });
  it.each([
    ['zero target', { ...ok, target: 0 }], ['a fraction', { ...ok, target: 1.5 }], ['too large', { ...ok, target: 100_001 }],
    ['rate 0', { ...ok, assumed_rate: 0 }], ['a rate the column would store as 0', { ...ok, assumed_rate: 0.00004 }], ['rate above 1', { ...ok, assumed_rate: 1.2 }], ['ends before it starts', { ...ok, ends_on: '2026-11-30' }],
    ['already over', { ...ok, starts_on: '2026-11-01', ends_on: '2026-12-01' }], ['longer than a year', { ...ok, ends_on: '2028-01-01' }],
    ['not a date', { ...ok, ends_on: '2026-13-45' }], ['an extra field', { ...ok, set_by: 'someone' }], ['no label', { ...ok, label: '  ' }],
  ])('refused: %s', (_l, x) => { expect(v(x).success).toBe(false); });
  it('leadership only; never the agent', () => {
    expect(mayEditTargets({ mgmt_role: 'owner' }, 'person')).toBe(true);
    expect(mayEditTargets({ mgmt_role: 'admin' }, 'person')).toBe(true);
    expect(mayEditTargets({ role: 'admin' }, 'person')).toBe(true); // legacy admin, no mgmt_role
    expect(mayEditTargets({ role: 'admin', mgmt_role: 'lead_intake' }, 'person')).toBe(false);
    expect(mayEditTargets({ mgmt_role: 'owner' }, 'agent')).toBe(false);
    expect(mayEditTargets(undefined, 'person')).toBe(false);
  });
});
