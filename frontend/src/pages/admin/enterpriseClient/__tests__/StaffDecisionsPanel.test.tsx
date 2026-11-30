/**
 * EP2.4 staff Decisions panel: asking sends question, context, visibility and a key; a failed send keeps the text and
 * retries with the SAME key, success clears it and the next question gets a new key; visibility is one PATCH and is
 * locked once answered; an unexpected reply is this panel's error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffDecisionsPanel from '../StaffDecisionsPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/decisions`;
const ROWS = [
  { id: 'd1', question: 'Round retainage?', context: null, clientVisible: true, answer: null, answeredBy: null, answeredAt: null },
  { id: 'd2', question: 'Use the Nov job list?', context: null, clientVisible: true, answer: 'yes', answeredBy: 'Jordan Lee', answeredAt: '2026-11-24T10:00:00Z' },
];

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffDecisionsPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: { decisions: ROWS } }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP2.4 StaffDecisionsPanel', () => {
  it('asks with question, context, visibility and a key; a failure keeps the text and reuses the key; success gives a new one', async () => {
    m.post.mockRejectedValueOnce({ response: { data: { error: 'Network' } } });
    await render();
    await act(async () => { type(q('[aria-label="Yes or no question"]') as HTMLInputElement, 'Owner review only above $25k?'); });
    await act(async () => { type(q('[aria-label="Context"]') as HTMLInputElement, 'From the Nov 24 meeting'); });
    await act(async () => { button('Ask the client').click(); });
    await settle();
    expect((q('[aria-label="Yes or no question"]') as HTMLInputElement).value).toBe('Owner review only above $25k?');
    await act(async () => { button('Ask the client').click(); });
    await settle();
    expect(m.post.mock.calls[0][0]).toBe(BASE);
    expect(m.post.mock.calls[0][1]).toMatchObject({ question: 'Owner review only above $25k?', context: 'From the Nov 24 meeting', clientVisible: true });
    expect(m.post.mock.calls[1][1].clientKey).toBe(m.post.mock.calls[0][1].clientKey);
    expect((q('[aria-label="Yes or no question"]') as HTMLInputElement).value).toBe('');
    await act(async () => { type(q('[aria-label="Yes or no question"]') as HTMLInputElement, 'Another?'); });
    await act(async () => { button('Ask the client').click(); });
    await settle();
    expect(m.post.mock.calls[2][1].clientKey).not.toBe(m.post.mock.calls[0][1].clientKey);
  });

  it('visibility is one PATCH; an answered decision shows who and is locked', async () => {
    await render();
    await act(async () => { (q('#dv-d1') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/d1`, { clientVisible: false });
    expect((q('#dv-d2') as HTMLInputElement).disabled).toBe(true);
    expect(container.textContent).toContain('Yes · Jordan Lee');
  });

  it('an unexpected reply is this panel\'s error, not a crash', async () => {
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
