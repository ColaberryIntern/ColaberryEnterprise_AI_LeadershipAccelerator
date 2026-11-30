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
const mockStageCounts = jest.fn();
jest.mock('../../sources/ghlPipelines', () => ({ readStageCounts: (...a: unknown[]) => mockStageCounts(...a) }));
const mockGuardCall = jest.fn(async (_op: string, fn: () => Promise<unknown>) => fn());
jest.mock('../../sources/sourceRegistry', () => ({ source: () => ({ guard: { call: (op: string, fn: () => Promise<unknown>) => mockGuardCall(op, fn) } }) }));
class FakeSourceError extends Error { constructor(readonly error_class: string) { super(error_class); } }
const GHL_COUNTS = { pipeline: 'Admissions Pipeline', total: 12828, stages: [{ stage: 'New Leads (No Value)', n: 1539 }, { stage: 'Customer', n: 1618 }] };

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
  mockStageCounts.mockResolvedValue(GHL_COUNTS);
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
  it('the lifecycle names a system per stage; GHL is the Admissions Pipeline count with its pull time', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.lifecycle[0]).toEqual({ stage: 'Lead and opportunity', system: 'ghl', value: 12828, pulled_at: NOW.toISOString(), note: 'Every opportunity in the GHL Admissions Pipeline, open or closed' });
    expect(a.ghl_pipeline).toEqual({ source: 'ghl', pulled_at: NOW.toISOString(), pipeline: 'Admissions Pipeline', total: 12828, stages: GHL_COUNTS.stages, unread: null });
    expect(mockStageCounts).toHaveBeenCalledWith('Admissions Pipeline');
    expect(mockGuardCall).toHaveBeenCalledWith('stageCounts', expect.any(Function));
    expect(a.not_read.map((n) => n.what)).toEqual(['Opportunity value in GHL', 'Lost reasons', 'Open House attendance and no-shows']);
  });
  it('GHL down, not connected, or without the pipeline: no number, the reason in words, and the rest of the screen still builds', async () => {
    mockStageCounts.mockRejectedValueOnce(new FakeSourceError('UpstreamUnavailable'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    let a = await buildAdmissions(NOW);
    expect(a.lifecycle[0]).toEqual({ stage: 'Lead and opportunity', system: 'ghl', value: null, pulled_at: null, note: 'Not read: GHL did not answer (UpstreamUnavailable)' });
    expect(a.ghl_pipeline).toMatchObject({ total: null, stages: [], pulled_at: null, unread: 'GHL did not answer (UpstreamUnavailable)' });
    expect(a.counts.length).toBeGreaterThan(0);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({ event: 'admissions_ops_ghl_pipeline_unread', error_class: 'UpstreamUnavailable' });
    mockStageCounts.mockRejectedValueOnce(new FakeSourceError('NotConnected'));
    a = await buildAdmissions(NOW);
    expect(a.ghl_pipeline.unread).toBe('GHL is not connected');
    mockStageCounts.mockResolvedValueOnce(null);
    a = await buildAdmissions(NOW);
    expect(a.ghl_pipeline.unread).toBe('GHL has no pipeline named "Admissions Pipeline"');
    mockStageCounts.mockRejectedValueOnce(new Error('boom'));
    a = await buildAdmissions(NOW);
    expect(a.ghl_pipeline.unread).toBe('GHL did not answer (UnexpectedError)');
    warn.mockRestore();
  });
  it('the platform lifecycle stages are unchanged by the GHL read', async () => {
    const a = await buildAdmissions(NOW);
    expect(a.lifecycle.slice(1).every((s) => s.system === 'app_colaberry' && typeof s.value === 'number' && s.pulled_at === NOW.toISOString())).toBe(true);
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
