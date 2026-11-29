// AO6.3 Payments: each reconciliation matched, mismatched and with one side down or not read; failed payments with one
// step; the plan mix; what waits on approval; and no card or bank detail anywhere in the payload.
const mockQ = { pa: jest.fn(), book: jest.fn(), fail: jest.fn(), plans: jest.fn() };
jest.mock('../paymentsQueries', () => ({
  readPaidVsActivated: (...a: unknown[]) => mockQ.pa(...a), readBookSchedules: (...a: unknown[]) => mockQ.book(...a),
  readFailures: (...a: unknown[]) => mockQ.fail(...a), readPlanMix: (...a: unknown[]) => mockQ.plans(...a),
}));
const mockGateway = jest.fn();
jest.mock('../../../billing/billingGatewayState', () => ({ getPaySimpleGatewayState: (...a: unknown[]) => mockGateway(...a) }));
const mockApprovals = jest.fn();
jest.mock('../../../../models/AdmissionsOpsApproval', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockApprovals(...a) } }));

import { buildPayments, compare, paidVsActivated, schedulesVsMemberships, stepFor, type Side } from '../paymentsOverview';

const NOW = new Date('2026-12-02T16:00:00.000Z');
const ok = (system: string, value: number): Side => ({ system, label: system, value, state: 'ok', note: null });
const BOOK = [{ schedule_id: '11', enrollment_id: 'e1', full_name: 'A', plan: 'monthly' }, { schedule_id: '12', enrollment_id: 'e2', full_name: 'B', plan: 'annual' }];

describe('AO6.3 reconciliation checks', () => {
  it('compare: matches, mismatches, a side down, a side not read; both values and both sources always shown', () => {
    expect(compare('x', 'X', ok('paysimple', 5), ok('app_colaberry', 5))).toMatchObject({ result: 'matches', detail: 'Both systems agree', left: { system: 'paysimple', value: 5 }, right: { system: 'app_colaberry', value: 5 } });
    expect(compare('x', 'X', ok('paysimple', 5), ok('app_colaberry', 3))).toMatchObject({ result: 'mismatch', detail: '2 exceptions' });
    expect(compare('x', 'X', { ...ok('paysimple', 0), value: null, state: 'down' }, ok('app_colaberry', 3))).toMatchObject({ result: 'could_not_check', detail: 'paysimple did not answer, so this was not compared', exceptions: [] });
    expect(compare('x', 'X', { system: 'tfc', label: 't', value: null, state: 'not_read', note: 'needs TFC' }, ok('app_colaberry', 3))).toMatchObject({ result: 'needs', detail: 'needs TFC' });
  });
  it('paid against activated: equal matches; a gap names each paid student without access', () => {
    expect(paidVsActivated({ paid: 3, activated: 3, marked_paid: 5, not_activated_count: 0, not_activated: [] })).toMatchObject({ result: 'matches', left: { note: '5 marked paid in our book; 2 of them without a live PaySimple charge (comp, TFC, sponsor, hand-marked or test), so not compared here' } });
    const c = paidVsActivated({ paid: 3, activated: 2, marked_paid: 3, not_activated_count: 1, not_activated: [{ id: 'e9', full_name: 'Marcus' }] });
    expect(c).toMatchObject({ result: 'mismatch', detail: '1 exception', exceptions: [{ label: 'Marcus: paid, no access', ref: 'e9' }], left: { system: 'paysimple', value: 3 }, right: { system: 'app_colaberry', value: 2 } });
  });
  it('schedules against memberships: the same set matches; each side-only record is named; PaySimple down is could_not_check', () => {
    expect(schedulesVsMemberships(['11', '12'], BOOK).result).toBe('matches');
    const m = schedulesVsMemberships(['11', '99'], BOOK);
    expect(m.result).toBe('mismatch');
    expect(m.exceptions.map((e) => e.label)).toEqual(['PaySimple schedule 99 has no membership in our book', 'B (annual): no live PaySimple schedule']);
    expect(schedulesVsMemberships(undefined, BOOK)).toMatchObject({ result: 'could_not_check', left: { system: 'paysimple', state: 'down', value: null }, right: { value: 2 } });
  });
  it('one step per failure, from what happened', () => {
    expect(stepFor('Bank reversed the payment')).toBe('Call; possible dispute: escalate');
    expect(stepFor('Card expired')).toBe('Send an update-card link');
    expect(stepFor('Card declined twice')).toBe('Payment-assistance message, offer a new date');
    expect(stepFor(null)).toBe('Payment-assistance message, offer a new date');
  });
});

describe('AO6.3 the overview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQ.pa.mockResolvedValue({ paid: 45, activated: 31, marked_paid: 60, not_activated_count: 14, not_activated: [{ id: 'e9', full_name: 'Marcus' }] });
    mockQ.book.mockResolvedValue(BOOK);
    mockQ.fail.mockResolvedValue([{ enrollment_id: 'e5', full_name: 'Dana', plan: 'monthly', reason: 'Card declined twice', last_attempt: '2026-11-24T12:00:00Z' }]);
    mockQ.plans.mockResolvedValue([{ plan: 'monthly', n: 27 }, { plan: 'annual', n: 8 }, { plan: 'other_paid', n: 18 }]);
    mockGateway.mockResolvedValue({ scheduleIds: ['11', '12'] });
    mockApprovals.mockResolvedValue([{ id: 'ap-1', action: 'payments.requestRefund', summary: 'Request a refund', level: 5, created_at: '2026-11-23T00:00:00Z' }]);
  });
  it('the five checks in order: three name what they need, two compare live; every check carries its pull time', async () => {
    const p = await buildPayments(NOW);
    expect(p.checks.map((c) => [c.id, c.result])).toEqual([
      ['ghl_won_vs_paysimple', 'needs'], ['tfc_vs_academic', 'needs'], ['paid_vs_activated', 'mismatch'], ['workforce_vs_payments', 'needs'], ['schedules_vs_memberships', 'matches'],
    ]);
    expect(p.checks.every((c) => c.pulled_at === NOW.toISOString())).toBe(true);
    expect(p.checks[0].detail).toBe('needs GHL opportunity data, which nothing reads yet');
    // the other side of an unread check is not presented as read
    expect(p.checks.filter((c) => c.result === 'needs').every((c) => c.left.state === 'not_read' && c.right.state === 'not_read')).toBe(true);
    expect(p.checks.find((c) => c.id === 'paid_vs_activated')?.detail).toBe('14 exceptions (the first 1 listed)');
  });
  it('PaySimple down: only the schedule check says it could not compare; the rest still answer', async () => {
    mockGateway.mockResolvedValue({});
    const p = await buildPayments(NOW);
    expect(p.checks.find((c) => c.id === 'schedules_vs_memberships')?.result).toBe('could_not_check');
    expect(p.checks.find((c) => c.id === 'paid_vs_activated')?.result).toBe('mismatch');
  });
  it('failures with one step; the plan mix with shares; level 5 requests wait on approval', async () => {
    const p = await buildPayments(NOW);
    expect(p.failures).toEqual([{ enrollment_id: 'e5', name: 'Dana', plan: 'monthly', what_happened: 'Card declined twice', last_attempt: '2026-11-24T12:00:00.000Z', step: 'Payment-assistance message, offer a new date', link: '/admin/admissions-ops/students/e5' }]);
    expect(p.plan_mix.plans.map((x) => [x.plan, x.n, x.share])).toEqual([['monthly', 27, 50.9], ['annual', 8, 15.1], ['other_paid', 18, 34]]);
    expect(p.waiting_on_approval).toEqual([{ id: 'ap-1', kind: 'Request a refund', summary: 'Request a refund', level: 5, created_at: '2026-11-23T00:00:00.000Z' }]);
    expect(mockApprovals.mock.calls[0][0].where).toEqual({ status: 'open', screen: ['payments', 'tfcAudit'] });
  });
  it('no card or bank detail anywhere in the payload', async () => {
    const keys: string[] = [];
    const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x); } };
    walk(await buildPayments(NOW));
    expect(keys.filter((k) => /card|account_?number|routing|cvv|expir|iban|bank/i.test(k))).toEqual([]);
  });
});

describe('AO6.3 the PaySimple side is only what PaySimple charged', () => {
  it('the PaySimple side is a non-comp PaySimple-paid subscription or a live PaySimple payment on the enrollment; comps and hand-marked rows are not on it', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'paymentsQueries.ts'), 'utf8') as string;
    const paidClause = /const PAYSIMPLE_PAID = `([^`]+)`/.exec(src)?.[1] ?? '';
    expect(paidClause).toContain("s.plan <> 'comp' AND s.paysimple_payment_id IS NOT NULL");
    expect(paidClause).toContain("e.paysimple_payment_id IS NOT NULL AND e.payment_mode = 'live'");
    expect(src).toContain('WHERE ${PAYSIMPLE_PAID} AND e.portal_enabled IS NOT TRUE'); // the exceptions list uses the same side
  });
  it('more than 20 exceptions: the detail states the real count, and says only the first are listed', () => {
    const list = Array.from({ length: 20 }, (_, k) => ({ id: `e${k}`, full_name: `S${k}` }));
    expect(paidVsActivated({ paid: 60, activated: 25, marked_paid: 60, not_activated_count: 35, not_activated: list }).detail).toBe('35 exceptions (the first 20 listed)');
  });
});
