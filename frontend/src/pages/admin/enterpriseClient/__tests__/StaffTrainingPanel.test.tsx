/**
 * EP3.2 staff training panel: seats save as an integer (bad input disables Save); a waiting invite can be approved or
 * declined (one POST each); a sent or declined invite has no buttons; an unexpected reply is this panel's error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffTrainingPanel from '../StaffTrainingPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'put' | 'post', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/training`;
const DATA = { seats: 2, seatsUsed: 2, invites: [
  { id: 'w1', email: 'dana@client.test', status: 'pending', requestedAt: '2026-11-30T10:00:00Z', sentAt: null },
  { id: 'w2', email: 'sam@client.test', status: 'sent', requestedAt: '2026-11-29T10:00:00Z', sentAt: '2026-11-29T10:00:00Z' },
] };

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffTrainingPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => Array.from(container.querySelectorAll(sel)) as HTMLElement[];
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: DATA }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP3.2 StaffTrainingPanel', () => {
  it('seats save as an integer; bad or unchanged input disables Save', async () => {
    await render();
    expect(button('Save seats').disabled).toBe(true);
    await act(async () => { type(q('[aria-label="Seats"]') as HTMLInputElement, '2.5'); });
    expect(button('Save seats').disabled).toBe(true);
    await act(async () => { type(q('[aria-label="Seats"]') as HTMLInputElement, '5'); });
    await act(async () => { button('Save seats').click(); });
    await settle();
    expect(m.put).toHaveBeenCalledWith(`${BASE}/seats`, { seats: 5 });
  });

  it('a waiting invite is approved or declined with one POST; a sent one has no buttons', async () => {
    await render();
    const rows = all('[data-testid="staff-training-invite"]');
    expect(rows[1].querySelectorAll('button')).toHaveLength(0);
    // seats full (2 of 2): the button says approving also adds a seat (follow-up to EP3.3's "3 / 2")
    expect(button('Approve and send')).toBeUndefined();
    await act(async () => { button('Approve, send and add a seat').click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(`${BASE}/invites/w1/approve`, {});
    await act(async () => { button('Decline').click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(`${BASE}/invites/w1/decline`, {});
  });

  it('a seat still free: the plain approve label', async () => {
    m.get.mockResolvedValue({ data: { ...DATA, seats: 3 } });
    await render();
    expect(button('Approve and send')).toBeDefined();
    expect(button('Approve, send and add a seat')).toBeUndefined();
  });

  it('an unexpected reply is this panel\'s error, not a crash', async () => {
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
