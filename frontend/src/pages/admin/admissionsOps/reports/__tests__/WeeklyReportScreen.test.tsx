import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import WeeklyReportScreen from '../WeeklyReportScreen';
import { getWeekly, sendWeeklyForApproval, type WeeklyPayload } from '../../../../../services/admissionsOpsWeeklyReportApi';

jest.mock('../../../../../services/admissionsOpsWeeklyReportApi', () => ({ getWeekly: jest.fn(), sendWeeklyForApproval: jest.fn() }));
const get = getWeekly as unknown as jest.Mock;
const send = sendWeeklyForApproval as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-29T18:00:00.000Z';
const W: WeeklyPayload = {
  week: { key: 'W2026-11-23', label: 'Week of Nov 23', start: '2026-11-23', end: '2026-11-29' }, compared_with: 'Week of Nov 16', notice: null,
  counts: [{ key: 'new_leads', label: 'New leads', value: 107, last_week: 90, unit: 'count', source: 'app.colaberry', pulled_at: AT },
    { key: 'revenue', label: 'Revenue on paid enrollments', value: 6659, last_week: null, unit: 'usd', source: 'app.colaberry', pulled_at: AT }],
  happened: ['New leads: 107, up from 90 last week.'], decisions: [{ what: 'Request a refund', where: 'Approvals' }],
  target: { label: 'Q4', target: 150, paid: 10, remaining: 140, days_left: 33, daily_required: 5, assumed_rate: 0.08 },
  sources: [{ source: 'app_colaberry', pulled_at: AT }], upcoming: [{ due_on: '2026-12-01', what: 'Workforce Solutions: Attendance dates' }], approval: null,
  delivery: 'In-app only (M0 Q12): approving records the decision; nothing is emailed.',
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(W); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { root.render(<MemoryRouter><WeeklyReportScreen /></MemoryRouter>); }); await flush(); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO8.2 Weekly Opportunity Report screen', () => {
  it('a mismatch puts the check-before-sending notice first, naming it, with the way to reconcile', async () => {
    get.mockResolvedValue({ ...W, notice: { text: 'Check before sending: the reconciliation found a mismatch that touches these figures.', mismatches: [{ label: 'Paid against activated', detail: '2 exceptions' }] } });
    await mount();
    const page = q('ops-weekly');
    expect(page?.firstElementChild?.getAttribute('data-testid')).toBe('weekly-notice');
    expect(q('weekly-notice')?.textContent).toContain('Paid against activated: 2 exceptions');
    expect(q('weekly-notice')?.querySelector('a')?.textContent).toBe('Reconcile in Payments');
  });
  it('no mismatch, no notice; counts show last week, an unread one says not read; target is a scenario', async () => {
    await mount();
    expect(q('weekly-notice')).toBeNull();
    expect(q('weekly-counts')?.textContent).toContain('107 new leads (90 last week)');
    expect(q('weekly-counts')?.textContent).toContain('(not read last week)');
    expect(q('weekly-target')?.textContent).toContain('A planning scenario at an assumed 8% conversion, not a forecast.');
  });
  it('sending creates an approval and says nothing was sent; once sent, the button gives way to the status', async () => {
    send.mockResolvedValue({ approval_id: 'ap-1', created: true, outcome: 'sent_to_approval' });
    await mount();
    get.mockResolvedValue({ ...W, approval: { id: 'ap-1', status: 'open', decided_by: null } });
    await act(async () => { (q('weekly-send')?.querySelector('button') as HTMLButtonElement).click(); }); await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(q('weekly-send-msg')?.textContent).toBe('Waiting in Approvals. Nothing was sent.');
    expect(q('weekly-send')?.textContent).toContain('Sent for approval: waiting in Approvals.');
    expect(q('weekly-send')?.querySelector('button')).toBeNull();
  });
  it('a failed load says so', async () => {
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('weekly-error')).not.toBeNull();
  });
});
