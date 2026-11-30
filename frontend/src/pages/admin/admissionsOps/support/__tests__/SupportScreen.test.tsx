import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import SupportScreen from '../SupportScreen';
import { getSupport, type AccessCheck, type SupportPayload } from '../../../../../services/admissionsOpsSupportApi';

jest.mock('../../../../../services/admissionsOpsSupportApi', () => ({ getSupport: jest.fn() }));
const get = getSupport as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-29T18:00:00.000Z';
const ACTIVATION: AccessCheck = { enrollment_id: 'e1', first_failed: 'activation', result: 'failed', resolution: 'Activate, then reply with login steps on the existing ticket', steps: [
  { step: 'payment', label: 'Payment', source: 'paysimple', state: 'passed', detail: 'PaySimple charge on file.' },
  { step: 'enrollment', label: 'Enrollment', source: 'app_colaberry', state: 'passed', detail: 'Registration on file (active).' },
  { step: 'activation', label: 'Activation', source: 'app_colaberry', state: 'failed', detail: 'Portal access was never granted.' }] };
const DOWN: AccessCheck = { enrollment_id: 'e2', first_failed: null, result: 'could_not_check', resolution: 'Check again when PaySimple answers', steps: [
  { step: 'payment', label: 'Payment', source: 'paysimple', state: 'could_not_check', detail: 'PaySimple is not answering, so this was not checked.' },
  { step: 'enrollment', label: 'Enrollment', source: 'app_colaberry', state: 'not_reached', detail: 'x' }, { step: 'activation', label: 'Activation', source: 'app_colaberry', state: 'not_reached', detail: 'x' }] };
const ALL: AccessCheck = { ...ACTIVATION, enrollment_id: 'e3', first_failed: null, result: 'all_passed', resolution: 'The records are fine: reply on the existing ticket with login steps', steps: ACTIVATION.steps.map((s) => ({ ...s, state: 'passed' })) };
const DATA: SupportPayload = {
  generated_at: AT, zendesk: { state: 'not_connected', needs: 'A Zendesk API token with read scope' },
  tickets: [
    { id: 't1', number: 101, title: 'Student support: DM conversation (Marcus Bell)', type: 'Mentor conversation (Reese)', status: 'todo', priority: 'medium', open_days: 5, assigned: 'AI staff', student: { enrollment_id: 'e1', name: 'Marcus Bell', link: '/admin/admissions-ops/students/e1' }, check: ACTIVATION },
    { id: 't2', number: 102, title: 'Curriculum question', type: 'Curriculum conversation (Dara)', status: 'todo', priority: 'low', open_days: 1, assigned: 'Unassigned', student: null, check: null },
    { id: 't3', number: 103, title: 'Can I log in?', type: 'Mentor conversation (Reese)', status: 'todo', priority: 'low', open_days: 0, assigned: 'AI staff', student: { enrollment_id: 'e3', name: 'Amara', link: '/admin/admissions-ops/students/e3' }, check: ALL },
  ],
  by_type: [{ type: 'Mentor conversation (Reese)', n: 2, share: 66.7 }, { type: 'Curriculum conversation (Dara)', n: 1, share: 33.3 }],
  paid_without_access: { count: 14, window_days: 90, students: [{ enrollment_id: 'e1', name: 'Marcus Bell', link: '/admin/admissions-ops/students/e1', open_tickets: 1, check: ACTIVATION }, { enrollment_id: 'e2', name: 'Lena', link: '/admin/admissions-ops/students/e2', open_tickets: 0, check: DOWN }] },
  procedure: [{ step: 'Payment', does: 'Confirm PaySimple charged it' }, { step: 'Enrollment', does: 'Confirm the registration in app.colaberry' }, { step: 'Activation', does: 'Check whether access was ever granted' }, { step: 'Reply', does: 'Only then draft the answer, on the existing ticket' }],
  rule: 'Before you reply to a student anywhere else, any open ticket for them shows here first, so no one starts a second thread.',
};
let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(DATA); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const mount = async () => { await act(async () => { root.render(<MemoryRouter><SupportScreen /></MemoryRouter>); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); };
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO7.1 Support screen', () => {
  it('each ticket shows which step failed, its source and the next step; all passing says so; no student says it was not checked', async () => {
    await mount();
    expect(q('ticket-check-101')?.textContent).toBe('Activation failed (app.colaberry): Portal access was never granted.Activate, then reply with login steps on the existing ticket.');
    expect(q('ticket-check-103')?.textContent).toContain('Payment, enrollment and activation all passed.');
    expect(q('ticket-102')?.textContent).toContain('Not checked: no student on the ticket.');
    expect(q('ticket-101')?.querySelector('a')?.getAttribute('href')).toBe('/admin/admissions-ops/students/e1');
  });
  it('a source down reads could not check with the system; paid-without-access counts exactly and points at the existing ticket', async () => {
    await mount();
    expect(q('pwa-check-e2')?.textContent).toContain('Payment could not check (PaySimple): PaySimple is not answering');
    expect(q('pwa-check-e2')?.getAttribute('data-result')).toBe('could_not_check');
    expect(host.textContent).toContain('14 paid in the last 90 days without portal access, the first 2 listed');
    expect(q('support-pwa')?.textContent).toContain('(1 open ticket: reply there)');
  });
  it('Zendesk is not connected and says what it needs; the rule and the four steps show; empty and failed states say so', async () => {
    await mount();
    expect(q('support-zendesk')?.textContent).toContain('Zendesk is not connected');
    expect(q('support-zendesk')?.textContent).toContain('A Zendesk API token with read scope');
    expect(q('support-rule')?.textContent).toBe(DATA.rule);
    expect(q('support-procedure')?.querySelectorAll('li')).toHaveLength(4);
    act(() => root.unmount()); root = createRoot(host);
    get.mockResolvedValue({ ...DATA, tickets: [], by_type: [], paid_without_access: { count: 0, window_days: 90, students: [] } });
    await mount();
    expect(q('support-no-tickets')).not.toBeNull();
    expect(q('pwa-none')).not.toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    get.mockRejectedValue(new Error('x'));
    await mount();
    expect(q('support-error')).not.toBeNull();
  });
});

describe('AO7.1 Zendesk banner follows the connection state', () => {
  it('a connected Zendesk shows no not-connected banner', async () => {
    get.mockResolvedValue({ ...DATA, zendesk: { state: 'connected', needs: '' } });
    await mount();
    expect(q('support-zendesk')).toBeNull();
    expect(q('ops-support')).not.toBeNull();
  });
});
