// AO6.1 Admissions: counts with source and pull time, the lifecycle naming each system, the platform pipeline, follow-ups
// last contact first, Open House, and what is not read; plus a draft to a prospect lands in Approvals, never sent.
const mockQ = { stages: jest.fn(), revenue: jest.fn(), follow: jest.fn(), oh: jest.fn() };
jest.mock('../admissionsQueries', () => ({
  readPipelineStages: (...a: unknown[]) => mockQ.stages(...a), readPaidRevenue: (...a: unknown[]) => mockQ.revenue(...a),
  readFollowUps: (...a: unknown[]) => mockQ.follow(...a), readOpenHouse: (...a: unknown[]) => mockQ.oh(...a),
}));
const mockFunnel = jest.fn();
jest.mock('../../today/funnel', () => ({ readFunnel: (...a: unknown[]) => mockFunnel(...a) }));
const mockTarget = jest.fn();
jest.mock('../../today/targets', () => ({ currentTarget: (...a: unknown[]) => mockTarget(...a) }));
const mockAlerts = jest.fn();
jest.mock('../../../../models/AdmissionsOpsAlert', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockAlerts(...a) } }));
jest.mock('../../sources/freshnessService', () => ({ readSystems: async () => [{ id: 'app_colaberry', synced_at: '2026-12-02T15:55:00.000Z' }] }));

import { buildAdmissions, periodFor, sortFollowUps } from '../admissionsOverview';

const NOW = new Date('2026-12-02T16:00:00.000Z');
const FUNNEL = { registrations: 557, confirmed_paid: 22, activated: 20, engaged: 14 };
beforeEach(() => {
  jest.clearAllMocks();
  mockFunnel.mockResolvedValue(FUNNEL);
  mockQ.revenue.mockResolvedValue({ total: 6659.4, enrollments: 19 });
  mockQ.stages.mockResolvedValue([{ stage: 'new_lead', n: 16965 }, { stage: 'contacted', n: 8822 }, { stage: 'enrolled', n: 14 }]);
  mockQ.follow.mockResolvedValue([
    { appointment_id: 'ap-3', lead_id: 9, name: 'Recent', email: 'r@example.test', due_at: '2026-12-02T17:00:00Z', title: null, last_at: '2026-11-30T15:00:00Z', last_channel: 'sms', last_gist: 'ok' },
    { appointment_id: 'ap-2', lead_id: 8, name: 'Dana', email: 'd@example.test', due_at: '2026-12-02T18:00:00Z', title: null, last_at: '2026-11-10T15:00:00Z', last_channel: 'call', last_gist: '  Asked about the monthly plan  ' },
    { appointment_id: 'ap-1', lead_id: 7, name: null, email: 'never@example.test', due_at: '2026-12-03T15:00:00Z', title: 'Call back', last_at: null, last_channel: null, last_gist: null },
  ]);
  mockQ.oh.mockResolvedValue([{ event_id: '2004289439668', registered: 241, linked: 241, paid_after: 3, first_registered: '2026-11-01T00:00:00Z' }]);
  mockTarget.mockResolvedValue(null);
  mockAlerts.mockResolvedValue([{ id: 'al-1', trigger: 'paid_not_activated', subject_label: 'Marcus', reason: 'Paid, but portal access is off.' }]);
});

describe('AO6.1 the Admissions overview', () => {
  it('every count names its source and pull time; won and revenue link to Payments', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.counts.map((c) => [c.key, c.value, c.source, c.pulled_at, c.link])).toEqual([
      ['registrations', 557, 'app_colaberry', NOW.toISOString(), null],
      ['confirmed_paid', 22, 'app_colaberry', NOW.toISOString(), '/admin/admissions-ops/payments'],
      ['activated', 20, 'app_colaberry', NOW.toISOString(), null],
      ['engaged', 14, 'app_colaberry', NOW.toISOString(), null],
      ['revenue', 6659, 'app_colaberry', NOW.toISOString(), '/admin/admissions-ops/payments'],
    ]);
  });
  it('the lifecycle names a system per stage, and the GHL stage nobody reads says so instead of a number', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.lifecycle[0]).toEqual({ stage: 'Lead and opportunity', system: 'ghl', value: null, pulled_at: null, note: 'Not read: nothing reads GHL opportunity stages yet' });
    expect(a.lifecycle.slice(1).every((s) => s.system === 'app_colaberry' && typeof s.value === 'number' && s.pulled_at === NOW.toISOString())).toBe(true);
    expect(a.lifecycle[0].pulled_at).toBeNull();
    expect(a.not_read.map((n) => n.what)).toEqual(['Opportunity stages, won value and lost reasons in GHL', 'Lost reasons', 'Open House attendance and no-shows']);
  });
  it('the platform pipeline keeps the Pipeline page order, zero-filled, and links there', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.pipeline.stages.map((s) => [s.stage, s.n])).toEqual([['new_lead', 16965], ['contacted', 8822], ['meeting_scheduled', 0], ['proposal_sent', 0], ['negotiation', 0], ['enrolled', 14], ['lost', 0]]);
    expect(a.pipeline.link).toBe('/admin/pipeline');
  });
  it('follow-ups arrive in any order and come out last contact first: never contacted on top, then oldest contact', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.follow_ups.map((f) => [f.lead_id, f.name, f.last_contact])).toEqual([
      [7, 'never@example.test', null],
      [8, 'Dana', { at: '2026-11-10T15:00:00.000Z', channel: 'call', gist: 'Asked about the monthly plan' }],
      [9, 'Recent', { at: '2026-11-30T15:00:00.000Z', channel: 'sms', gist: 'ok' }],
    ]);
    expect(a.follow_ups[0].link).toBe('/admin/leads/7');
  });
  it('exceptions are today\'s admissions alerts; Open House shows registrants and later payers', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.exceptions).toEqual([{ id: 'al-1', trigger: 'Paid but not activated', subject: 'Marcus', reason: 'Paid, but portal access is off.' }]);
    expect(mockAlerts.mock.calls[0][0].where).toEqual({ alert_day: '2026-12-02', status: 'open', section: 'admissions' });
    expect(a.open_house).toEqual({ source: 'app_colaberry', pulled_at: NOW.toISOString(), events: [{ event_id: '2004289439668', first_registered: '2026-11-01T00:00:00.000Z', registered: 241, linked: 241, paid_after: 3 }] });
  });
  it('the period is the current target when one covers today, else the last 30 days (Central)', async () => {
    expect(periodFor('2026-12-02', null)).toEqual({ label: 'Last 30 days', starts_on: '2026-11-03', ends_on: '2026-12-02', from_target: false });
    expect(periodFor('2026-12-02', { label: 'December cohort', starts_on: '2026-12-01', ends_on: '2026-12-31' })).toMatchObject({ from_target: true, starts_on: '2026-12-01' });
    mockTarget.mockResolvedValue({ label: 'December cohort', starts_on: '2026-12-01', ends_on: '2026-12-31' });
    await buildAdmissions(NOW);
    expect(mockFunnel).toHaveBeenLastCalledWith('2026-12-01', '2026-12-31', NOW);
  });
});

describe('AO6.1 sortFollowUps ties', () => {
  it('equal last contact: the earlier due first, then the appointment id (stable)', () => {
    const r = (id: string, last: string | null, due: string) => ({ appointment_id: id, lead_id: 1, name: null, email: null, due_at: due, title: null, last_at: last, last_channel: null, last_gist: null });
    expect(sortFollowUps([r('b', null, '2026-12-03T00:00:00Z'), r('a', null, '2026-12-03T00:00:00Z'), r('c', null, '2026-12-02T00:00:00Z')]).map((x) => x.appointment_id)).toEqual(['c', 'a', 'b']);
  });
});
