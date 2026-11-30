/**
 * EP2.5 staff Issues panel: a status change is one PATCH; a note is internal unless ticked and carries a key; a failed
 * note keeps its text and resends with the SAME key; success clears it and the next note gets a new key; each note shows
 * whether the client sees it; an unexpected reply is this panel's error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffIssuesPanel from '../StaffIssuesPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/issues`;
const ISSUES = [{ id: 'i1', number: 14, title: 'Priced one way', detail: null, severity: 'high', status: 'new', reportedBy: 'Jordan Lee',
  notes: [{ id: 'n1', body: 'Our pricing table', clientVisible: false, author: 'Karun' }] }];

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffIssuesPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: { issues: ISSUES } }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP2.5 StaffIssuesPanel', () => {
  it('status is one PATCH; existing notes show whether the client sees them', async () => {
    await render();
    expect(q('[data-testid="staff-issue"]')!.textContent).toContain('Internal');
    const sel = q('[aria-label="Status of #14"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'in_progress'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/i1`, { status: 'in_progress' });
  });

  it('a note is internal unless ticked, keyed; a failure keeps text and key; success gives a new key', async () => {
    m.post.mockRejectedValueOnce({ response: { data: { error: 'Network' } } });
    await render();
    const box = () => q('[aria-label="Note on #14"]') as HTMLInputElement;
    await act(async () => { type(box(), 'Root cause found'); });
    await act(async () => { button('Add note').click(); });
    await settle();
    expect(m.post.mock.calls[0][1]).toMatchObject({ body: 'Root cause found', clientVisible: false });
    expect(box().value).toBe('Root cause found');
    await act(async () => { (q('#iv-i1') as HTMLInputElement).click(); });
    await act(async () => { button('Add note').click(); });
    await settle();
    expect(m.post.mock.calls[1][1]).toMatchObject({ clientVisible: true });
    expect(m.post.mock.calls[1][1].clientKey).toBe(m.post.mock.calls[0][1].clientKey);
    expect(box().value).toBe('');
    await act(async () => { type(box(), 'Next'); });
    await act(async () => { button('Add note').click(); });
    await settle();
    expect(m.post.mock.calls[2][1].clientKey).not.toBe(m.post.mock.calls[0][1].clientKey);
    expect(m.post.mock.calls[2][1].clientVisible).toBe(false); // the tick resets after a sent note
  });

  it('an unexpected reply is this panel\'s error, not a crash', async () => {
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
