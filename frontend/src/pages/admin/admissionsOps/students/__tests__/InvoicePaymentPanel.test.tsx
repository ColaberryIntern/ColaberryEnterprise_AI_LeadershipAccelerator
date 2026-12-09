import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import InvoicePaymentPanel, { invoiceSummary } from '../InvoicePaymentPanel';
import { postInvoicePayment, type InvoicePaymentResult } from '../../../../../services/admissionsOpsInvoicePaymentApi';

jest.mock('../../../../../services/admissionsOpsInvoicePaymentApi', () => ({ postInvoicePayment: jest.fn() }));
const post = postInvoicePayment as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const REF = '11111111-1111-4111-8111-111111111111';
const PAYMENT = { id: '159172611', amount_cents: 89400, status: 'Posted', paid_at: '2026-12-05T04:26:48.000Z' };
const RESULT = (over: Partial<InvoicePaymentResult>): InvoicePaymentResult => ({
  outcome: 'preview', reason: null, message: 'Ready', payment: PAYMENT, price_cents: 178800, credit_cents: 89400, member_until: null, ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
function type(value: string) {
  const input = host.querySelector('#invoice-payment-id') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function click(id: string) { await act(async () => { q(id)!.click(); }); }

describe('InvoicePaymentPanel', () => {
  it('Check previews (confirm=false), then Apply confirms and refreshes the page', async () => {
    const onApplied = jest.fn();
    act(() => root.render(<InvoicePaymentPanel studentRef={REF} onApplied={onApplied} />));
    type('159172611');
    post.mockResolvedValueOnce(RESULT({}));
    await click('invoice-check');
    expect(post).toHaveBeenLastCalledWith(REF, { payment_id: '159172611', plan: 'annual', confirm: false });
    expect(q('invoice-result')!.dataset.outcome).toBe('preview');
    expect(onApplied).not.toHaveBeenCalled();

    post.mockResolvedValueOnce(RESULT({ outcome: 'applied', message: 'Done.', member_until: '2027-12-05T04:26:48.000Z' }));
    await click('invoice-apply');
    expect(post).toHaveBeenLastCalledWith(REF, { payment_id: '159172611', plan: 'annual', confirm: true });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(q('invoice-apply')).toBeNull();
  });

  it('a refusal shows the reason, offers no Apply, and does not refresh', async () => {
    const onApplied = jest.fn();
    act(() => root.render(<InvoicePaymentPanel studentRef={REF} onApplied={onApplied} />));
    type('159172611');
    post.mockResolvedValueOnce(RESULT({ outcome: 'refused', reason: 'amount_mismatch', message: 'The payment is $447.00 ...' }));
    await click('invoice-check');
    expect(q('invoice-result')!.textContent).toContain('$447.00');
    expect(q('invoice-apply')).toBeNull();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('Check stays disabled until the ID is a number', () => {
    act(() => root.render(<InvoicePaymentPanel studentRef={REF} onApplied={jest.fn()} />));
    expect((q('invoice-check') as HTMLButtonElement).disabled).toBe(true);
    type('12a');
    expect((q('invoice-check') as HTMLButtonElement).disabled).toBe(true);
    type('159172611');
    expect((q('invoice-check') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a server error shows the server message and changes nothing', async () => {
    act(() => root.render(<InvoicePaymentPanel studentRef={REF} onApplied={jest.fn()} />));
    type('159172611');
    post.mockRejectedValueOnce({ response: { data: { error: 'A payment is applied by a person.' } } });
    await click('invoice-check');
    expect(q('invoice-error')!.textContent).toBe('A payment is applied by a person.');
  });
});

describe('invoiceSummary', () => {
  it('states the payment and the plan math in plain dollars', () => {
    expect(invoiceSummary(RESULT({}))).toMatch(/^PaySimple payment 159172611: \$894\.00 \(Posted, paid .+\)\. Plan: \$1788\.00 less \$894\.00 credit\.$/);
    expect(invoiceSummary(RESULT({ payment: null }))).toBeNull();
  });
});
