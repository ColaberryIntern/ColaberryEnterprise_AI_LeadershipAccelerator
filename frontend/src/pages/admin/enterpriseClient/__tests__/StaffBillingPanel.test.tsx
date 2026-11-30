/**
 * EP3.1 staff billing panel: dollars typed become integer cents (and bad amounts disable Add); an invoice add sends the
 * fields and a key, keeps the form and the SAME key on failure, and resets both on success; a status change is one
 * PATCH; a draft shows "Internal"; an unexpected reply is this panel's error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffBillingPanel, { dollarsToCents } from '../StaffBillingPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/billing`;
const BILLING = {
  contracts: [{ id: 'c1', title: 'AI estimating pilot', term: 'pilot, 12 weeks', status: 'sent', signedOn: null }],
  invoices: [{ id: 'i1', number: 'INV-1', description: 'Signing', amountCents: 1500000, status: 'draft', dueOn: null, sentOn: null, paidOn: null }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffBillingPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: BILLING }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP3.1 StaffBillingPanel', () => {
  it('dollars to integer cents, refusing anything that is not an amount', () => {
    expect(dollarsToCents('$15,000')).toBe(1500000);
    expect(dollarsToCents('15000.5')).toBe(1500050);
    expect(dollarsToCents('0.07')).toBe(7);
    for (const bad of ['', '-5', '1.234', 'abc', '1e5']) expect(dollarsToCents(bad)).toBeNull();
  });

  it('adding an invoice sends integer cents and a key; failure keeps form and key; success resets both', async () => {
    m.post.mockRejectedValueOnce({ response: { data: { error: 'That invoice number is already used for this client' } } });
    await render();
    await act(async () => { type(q('[aria-label="Invoice number"]') as HTMLInputElement, 'INV-2'); });
    await act(async () => { type(q('[aria-label="Milestone"]') as HTMLInputElement, 'Test complete'); });
    await act(async () => { type(q('[aria-label="Amount in dollars"]') as HTMLInputElement, 'abc'); });
    expect(button('Add invoice').disabled).toBe(true);
    await act(async () => { type(q('[aria-label="Amount in dollars"]') as HTMLInputElement, '$15,000'); });
    await act(async () => { button('Add invoice').click(); });
    await settle();
    expect(m.post.mock.calls[0][0]).toBe(`${BASE}/invoices`);
    expect(m.post.mock.calls[0][1]).toMatchObject({ number: 'INV-2', description: 'Test complete', amountCents: 1500000, status: 'draft' });
    expect(q('[role="alert"]')!.textContent).toContain('already used');
    expect((q('[aria-label="Invoice number"]') as HTMLInputElement).value).toBe('INV-2');
    await act(async () => { button('Add invoice').click(); });
    await settle();
    expect(m.post.mock.calls[1][1].clientKey).toBe(m.post.mock.calls[0][1].clientKey);
    expect((q('[aria-label="Invoice number"]') as HTMLInputElement).value).toBe('');
  });

  it('a status change is one PATCH; a draft is marked Internal', async () => {
    await render();
    expect(q('[data-testid="staff-invoice"]')!.textContent).toContain('Internal');
    const sel = q('[aria-label="Status of INV-1"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'sent'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/invoices/i1`, { status: 'sent' });
    const cs = q('[aria-label="Status of AI estimating pilot"]') as HTMLSelectElement;
    await act(async () => { cs.value = 'signed'; cs.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/contracts/c1`, { status: 'signed' });
  });

  it('a paid invoice shows its date and staff can correct it; leaving paid asks first and does nothing if declined', async () => {
    m.get.mockResolvedValue({ data: { ...BILLING, invoices: [{ ...BILLING.invoices[0], status: 'paid', paidOn: '2026-11-30' }] } });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await render();
    const date = q('[aria-label="Paid on, INV-1"]') as HTMLInputElement;
    expect(date.value).toBe('2026-11-30');
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(date, '2026-11-24'); date.dispatchEvent(new Event('input', { bubbles: true })); date.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/invoices/i1`, { paidOn: '2026-11-24' });
    m.patch.mockClear();
    const sel = q('[aria-label="Status of INV-1"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'sent'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(m.patch).not.toHaveBeenCalled();
    await act(async () => { sel.value = 'sent'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/invoices/i1`, { status: 'sent' });
    confirm.mockRestore();
  });

  it('follow-up: a sent or paid invoice shows its sent date and staff can correct it; a draft has none', async () => {
    m.get.mockResolvedValue({ data: { ...BILLING, invoices: [{ ...BILLING.invoices[0], status: 'sent', sentOn: '2026-11-30' }] } });
    await render();
    const date = q('[aria-label="Sent on, INV-1"]') as HTMLInputElement;
    expect(date.value).toBe('2026-11-30');
    expect(q('[aria-label="Paid on, INV-1"]')).toBeNull();
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(date, '2026-11-03'); date.dispatchEvent(new Event('input', { bubbles: true })); date.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/invoices/i1`, { sentOn: '2026-11-03' });
    act(() => root?.unmount()); container.remove();
    m.get.mockResolvedValue({ data: BILLING });
    await render();
    expect(q('[aria-label="Sent on, INV-1"]')).toBeNull();
  });

  it('follow-up (seen on production): a paid invoice\'s two dates each carry a visible word, Sent and Paid', async () => {
    m.get.mockResolvedValue({ data: { ...BILLING, invoices: [{ ...BILLING.invoices[0], status: 'paid', sentOn: '2026-11-03', paidOn: '2026-11-29' }] } });
    await render();
    const wordOf = (aria: string) => (q(`[aria-label="${aria}"]`)!.closest('label') as HTMLLabelElement).textContent!.trim();
    expect(wordOf('Sent on, INV-1')).toBe('Sent');
    expect(wordOf('Paid on, INV-1')).toBe('Paid');
    expect((q('[aria-label="Sent on, INV-1"]') as HTMLInputElement).value).toBe('2026-11-03');
    expect((q('[aria-label="Paid on, INV-1"]') as HTMLInputElement).value).toBe('2026-11-29');
  });

  it('a signed contract shows its signing date; leaving signed asks first', async () => {
    m.get.mockResolvedValue({ data: { ...BILLING, contracts: [{ ...BILLING.contracts[0], status: 'signed', signedOn: '2026-11-21' }] } });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await render();
    expect((q('[aria-label="Signed on, AI estimating pilot"]') as HTMLInputElement).value).toBe('2026-11-21');
    const sel = q('[aria-label="Status of AI estimating pilot"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'sent'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(m.patch).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('an unexpected reply is this panel\'s error, not a crash', async () => {
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
