// AO8.2 the Weekly Opportunity Report: counts against last week, a check-before-sending notice whenever a
// reconciliation mismatch exists (and never otherwise), decisions and target, and sending to leadership as ONE
// level-5 Approvals item per week, whoever sends it, carrying the report text. Nothing is emailed (M0 Q12).
const logRows: Array<Record<string, unknown>> = [];
const approvals = new Map<string, Record<string, unknown>>();
const mockPayments = jest.fn();
const mockTarget = jest.fn();
const mockRequests = jest.fn();
const mockSnapshot = jest.fn();
const mockFunnel = jest.fn();
jest.mock('../../../../config/database', () => ({ sequelize: { transaction: (fn: (t: unknown) => unknown) => fn({}) } }));
jest.mock('../../../../models/AdmissionsOpsAgentLog', () => ({ __esModule: true, default: {
  findOne: jest.fn(async ({ where }: { where: { request_id: string } }) => logRows.find((r) => r.request_id === where.request_id) ?? null),
  bulkCreate: jest.fn(async (rows: Array<Record<string, unknown>>) => { for (const r of rows) if (!logRows.some((x) => x.request_id === r.request_id)) logRows.push(r); }),
} }));
jest.mock('../../../../models/AdmissionsOpsApproval', () => ({ __esModule: true, default: {
  findOrCreate: jest.fn(async ({ where, defaults }: { where: { request_id: string }; defaults: Record<string, unknown> }) => {
    const hit = [...approvals.values()].find((a) => a.request_id === where.request_id); if (hit) return [hit, false];
    const row = { id: `ap-${approvals.size + 1}`, status: 'open', decided_by: null, created_at: new Date(), ...defaults }; approvals.set(row.id as string, row); return [row, true];
  }),
  findOne: jest.fn(async ({ where }: { where: { request_id: string } }) => [...approvals.values()].find((a) => a.request_id === where.request_id) ?? null),
  findAll: jest.fn(async ({ where }: { where: { status: string; level: number } }) => [...approvals.values()].filter((a) => a.status === where.status && a.level === where.level)),
} }));
jest.mock('../../agentReadActions', () => ({ isReadAction: () => false, runReadAction: jest.fn() }));
jest.mock('../../payments/paymentsOverview', () => ({ buildPayments: (...a: unknown[]) => mockPayments(...a) }));
jest.mock('../../today/targets', () => ({ currentTarget: (...a: unknown[]) => mockTarget(...a) }));
jest.mock('../../compliance/complianceStore', () => ({ listRequests: () => mockRequests() }));
jest.mock('../../tfc/tfcStore', () => ({ latestSnapshot: () => mockSnapshot() }));
jest.mock('../../today/funnel', () => ({ readFunnel: (...a: unknown[]) => mockFunnel(...a) }));
jest.mock('../../admissions/admissionsQueries', () => ({ readPipelineStages: async () => [], readPaidRevenue: async () => ({ total: 1000, enrollments: 2 }) }));
jest.mock('../../academics/academicsQueries', () => ({ readCohorts: async () => [], readMembers: async () => [] }));
jest.mock('../../academics/academicsOverview', () => ({ nextAnniversary: () => 0 }));
jest.mock('../../payments/paymentsQueries', () => ({ readFailures: async () => [], readPlanMix: async () => [] }));
jest.mock('../../compliance/complianceQueries', () => ({ readInvoices: async () => [] }));
jest.mock('../../alerts/alertEngine', () => ({ centralDay: (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now) }));
jest.mock('../reportQueries', () => ({ readLeadsInPeriod: async (start: string) => (start === '2026-11-23' ? { created: 107, moved: 57 } : { created: 90, moved: 40 }) }));

import { assembleWeekly, buildWeekly, renderText, requestIdFor, sendForApproval } from '../weeklyReport';
import type { Caller } from '../../intentService';

const NOW = new Date('2026-11-29T18:00:00Z');
const TAIWO: Caller = { onBehalfOf: 'taiwo@example.test', mgmtRole: 'lead_intake', actor: 'person', agentId: null, agentVersion: null };
const ALI: Caller = { ...TAIWO, onBehalfOf: 'ali@example.test', mgmtRole: 'owner' };
const AGENT: Caller = { ...TAIWO, actor: 'agent', agentId: 'aura', agentVersion: '0.1' };
const MISMATCH = { id: 'paid_vs_activated', label: 'Paid against activated (last 90 days)', result: 'mismatch', detail: '2 exceptions' };
beforeEach(() => {
  logRows.length = 0; approvals.clear(); jest.clearAllMocks();
  mockPayments.mockResolvedValue({ checks: [{ ...MISMATCH, result: 'matches', detail: 'Both systems agree' }] });
  mockTarget.mockResolvedValue(null); mockRequests.mockResolvedValue([]); mockSnapshot.mockResolvedValue(null);
  mockFunnel.mockImplementation(async (start: string) => (start === '2026-11-23' ? { registrations: 40, confirmed_paid: 10, activated: 9, engaged: 5 } : { registrations: 30, confirmed_paid: 10, activated: 6, engaged: 4 }));
});

describe('AO8.2 the check-before-sending notice', () => {
  it('a reconciliation mismatch always shows the notice, naming it; the text the approver sees leads with it', async () => {
    mockPayments.mockResolvedValue({ checks: [MISMATCH, { id: 'x', label: 'Schedules', result: 'could_not_check', detail: 'paysimple did not answer' }] });
    const w = await buildWeekly(NOW);
    expect(w.notice).toEqual({ text: 'Check before sending: the reconciliation found a mismatch that touches these figures.', mismatches: [{ label: MISMATCH.label, detail: '2 exceptions' }] });
    expect(renderText(w).split('\n').slice(1, 3)).toEqual([w.notice!.text, `- ${MISMATCH.label}: 2 exceptions`]);
  });
  it('no mismatch, no notice (a check that could not run is not a mismatch)', async () => {
    mockPayments.mockResolvedValue({ checks: [{ ...MISMATCH, result: 'matches' }, { id: 'x', label: 'Schedules', result: 'could_not_check', detail: 'd' }] });
    const w = await buildWeekly(NOW);
    expect(w.notice).toBeNull();
    expect(renderText(w)).not.toContain('Check before sending');
  });
});

describe('AO8.2 the report', () => {
  it('counts against last week with their sources; what happened names each change', async () => {
    const w = await buildWeekly(NOW);
    expect(w.week).toMatchObject({ key: 'W2026-11-23', start: '2026-11-23', end: '2026-11-29' });
    expect(w.counts.find((c) => c.key === 'new_leads')).toMatchObject({ value: 107, last_week: 90, source: 'app.colaberry' });
    expect(w.happened).toEqual(['New leads: 107, up from 90 last week.', 'Registrations: 40, up from 30 last week.', 'Activated: 9, up from 6 last week.']);
    expect(w.delivery).toContain('nothing is emailed');
  });
  it('decisions: waiting level-5 items, TFC students still in IPBC, and the target pace; upcoming deadlines within 14 days', async () => {
    approvals.set('x', { id: 'x', request_id: 'refund-1', status: 'open', level: 5, summary: 'Request a refund' });
    mockSnapshot.mockResolvedValue({ accounts: [{ contract_status: 'cancelled', academic_status: 'active_in_ipbc', withdrawal_request: false, previously_extended: false }] });
    mockTarget.mockResolvedValue({ label: 'Q4', target: 150, starts_on: '2026-11-01', ends_on: '2026-12-31', assumed_rate: 0.08 });
    mockRequests.mockResolvedValue([{ due_on: '2026-12-01', agency: 'Workforce Solutions', asked: 'Attendance dates' }, { due_on: '2027-01-30', agency: 'TWC', asked: 'Later' }]);
    const w = await buildWeekly(NOW);
    expect(w.decisions.map((d) => d.where)).toEqual(['Approvals', 'TFC audit', 'Today']);
    expect(w.target).toMatchObject({ target: 150, paid: 10, remaining: 140, days_left: 33 });
    expect(w.upcoming).toEqual([{ due_on: '2026-12-01', what: 'Workforce Solutions: Attendance dates' }]);
  });
  it('pure: an unread count shows not read in the text, never a number', () => {
    const w = assembleWeekly({ week: { cadence: 'weekly', key: 'W1', start: 'a', end: 'b', label: 'L' }, previousWeek: { cadence: 'weekly', key: 'W0', start: 'a', end: 'b', label: 'P' }, now: NOW, today: '2026-11-29',
      current: [], last: [], mismatches: [], waitingLevel5: [], tfcStillInIpbc: null, target: null, paidInTarget: null, upcoming: [], approval: null });
    expect(renderText(w)).toContain('New leads: not read (last week not read)');
  });
});

describe('AO8.2 sending is one approval per week', () => {
  it('the first send creates one level-5 item with the report text; a second send by anyone, or a replay, creates nothing', async () => {
    const a = await sendForApproval(TAIWO, NOW);
    expect(a).toMatchObject({ created: true, outcome: 'sent_to_approval' });
    const item = [...approvals.values()][0];
    expect(item).toMatchObject({ request_id: requestIdFor('W2026-11-23'), level: 5, action: 'weeklyReport.sendToLeadership' });
    expect((item.params as Record<string, string>).body).toContain('Weekly Opportunity Report, Week of Nov 23');
    expect(await sendForApproval(ALI, NOW)).toEqual({ approval_id: a.approval_id, created: false, outcome: 'already_waiting' });
    expect(await sendForApproval(AGENT, NOW)).toEqual({ approval_id: a.approval_id, created: false, outcome: 'already_waiting' });
    expect(approvals.size).toBe(1);
    expect((await buildWeekly(NOW)).approval).toEqual({ id: a.approval_id, status: 'open', decided_by: null });
  });
  it('the agent can send it for approval too: level 5 only ever waits for a person', async () => {
    expect(await sendForApproval(AGENT, NOW)).toMatchObject({ created: true, outcome: 'sent_to_approval' });
  });
  it('a new week is a new item', async () => {
    await sendForApproval(TAIWO, NOW);
    await sendForApproval(TAIWO, new Date('2026-12-02T18:00:00Z'));
    expect([...approvals.values()].map((a) => a.request_id)).toEqual([requestIdFor('W2026-11-23'), requestIdFor('W2026-11-30')]);
  });
});

describe('AO8.2 failure paths', () => {
  it('two people sending at the same instant: the loser answers already waiting, one item', async () => {
    const Approval = jest.requireMock('../../../../models/AdmissionsOpsApproval').default;
    await sendForApproval(TAIWO, NOW);
    // ALI's two lookups (the report's and the send's) ran before TAIWO's item landed: both miss; only the re-read after
    // the refused create sees it.
    Approval.findOne.mockImplementationOnce(async () => null).mockImplementationOnce(async () => null);
    expect(await sendForApproval(ALI, NOW)).toMatchObject({ created: false, outcome: 'already_waiting' });
    expect(approvals.size).toBe(1);
  });
  it('a payments outage fails the whole report: it is never shown without its notice', async () => {
    mockPayments.mockRejectedValue(Object.assign(new Error('paysimple down'), { name: 'UpstreamUnavailable' }));
    await expect(buildWeekly(NOW)).rejects.toThrow('paysimple down');
    await expect(sendForApproval(TAIWO, NOW)).rejects.toThrow('paysimple down');
    expect(approvals.size).toBe(0);
  });
});
