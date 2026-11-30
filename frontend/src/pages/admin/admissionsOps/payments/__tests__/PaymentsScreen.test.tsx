import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import PaymentsScreen from '../PaymentsScreen';
import { getPayments, type PaymentsPayload } from '../../../../../services/admissionsOpsPaymentsApi';

jest.mock('../../../../../services/admissionsOpsPaymentsApi', () => ({ getPayments: jest.fn() }));
const get = getPayments as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-12-02T16:00:00.000Z';
const DATA: PaymentsPayload = {
  generated_at: AT,
  checks: [
    { id: 'ghl_won_vs_paysimple', label: 'GHL Won against PaySimple', left: { system: 'ghl', label: 'Won opportunities', value: null, state: 'not_read', note: 'needs GHL opportunity data' }, right: { system: 'paysimple', label: 'Payments', value: null, state: 'not_read', note: 'not compared' }, result: 'needs', detail: 'needs GHL opportunity data', exceptions: [], pulled_at: AT },
    { id: 'paid_vs_activated', label: 'Paid against activated (last 90 days)', left: { system: 'paysimple', label: 'Charged by PaySimple', value: 19, state: 'ok', note: '45 marked paid in our book; 26 of them without a live PaySimple charge (comp, TFC, sponsor, hand-marked or test), so not compared here' }, right: { system: 'app_colaberry', label: 'Portal access on', value: 31, state: 'ok', note: null }, result: 'mismatch', detail: '1 exception', exceptions: [{ label: 'Marcus: paid, no access', ref: 'e9' }], pulled_at: AT },
    { id: 'schedules_vs_memberships', label: 'PaySimple recurring schedules against memberships', left: { system: 'paysimple', label: 'Live recurring schedules', value: null, state: 'down', note: 'PaySimple did not answer' }, right: { system: 'app_colaberry', label: 'Memberships', value: 9, state: 'ok', note: null }, result: 'could_not_check', detail: 'paysimple did not answer, so this was not compared', exceptions: [], pulled_at: AT },
  ],
  failures: [{ enrollment_id: 'e5', name: 'Dana', plan: 'monthly', what_happened: 'Card declined twice', last_attempt: AT, step: 'Payment-assistance message, offer a new date', link: '/admin/admissions-ops/students/e5' }],
  plan_mix: { total: 53, source: 'app_colaberry', pulled_at: AT, plans: [{ plan: 'monthly', label: 'AI monthly', n: 27, share: 50.9 }] },
  waiting_on_approval: [{ id: 'ap-1', kind: 'Request a refund', summary: 'Request a refund', level: 5, created_at: AT }],
  rule: 'Refunds, recalls, adjustments, suspensions and forgiveness always wait for a person.',
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => { await act(async () => { root.render(<MemoryRouter><PaymentsScreen /></MemoryRouter>); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO6.3 Payments screen', () => {
  it('each check shows both sides with their sources; a side not read or down says so instead of a number', async () => {
    await mount();
    expect(q('check-paid_vs_activated')?.textContent).toContain('PaySimple: 19 charged by PaySimple');
    expect(q('side-note-paid_vs_activated-0')?.textContent).toContain('45 marked paid in our book; 26 of them without a live PaySimple charge');
    expect(q('side-note-paid_vs_activated-1')).toBeNull();
    expect(q('check-paid_vs_activated')?.textContent).toContain('app.colaberry: 31 portal access on');
    expect(q('check-ghl_won_vs_paysimple')?.textContent).toContain('GHL: not read');
    expect(q('check-schedules_vs_memberships')?.textContent).toContain('PaySimple: did not answer');
    expect(q('check-schedules_vs_memberships')?.getAttribute('data-result')).toBe('could_not_check');
    expect(host.querySelector('[data-testid="exceptions-paid_vs_activated"] a')?.getAttribute('href')).toBe('/admin/admissions-ops/students/e9');
  });
  it('failures carry one suggested step; level 5 requests wait on approval; no card detail is shown', async () => {
    await mount();
    expect(q('payments-failures')?.textContent).toContain('Suggested: Payment-assistance message, offer a new date.');
    expect(q('payments-waiting')?.textContent).toContain('Request a refund (level 5)');
    expect(host.textContent).not.toMatch(/\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b|last4|routing/i);
  });
  it('no failures says so; a failed load says so', async () => {
    get.mockResolvedValue({ ...DATA, failures: [] });
    await mount();
    expect(q('failures-none')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('payments-error')).not.toBeNull();
  });
});
