/**
 * EP3.1 Contract and billing (client): the three cards (contract signed / not signed / not shared, invoiced to date with
 * milestone count, paid with overdue or outstanding), one row per invoice with money, due day and status in words
 * (Paid <day>, Invoiced, Overdue, Not invoiced); empty and error states; money formatting.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockGet = jest.fn();
jest.mock('../../../../services/clientBillingApi', () => {
  const real = jest.requireActual('../../../../services/clientBillingApi');
  return { ...real, getBilling: (...a: unknown[]) => mockGet(...a) };
});

/* eslint-disable import/first */
import BillingScreen from '../BillingScreen';
import { fmtMoney } from '../../../../services/clientBillingApi';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = {
  contract: { title: 'AI estimating pilot', term: 'pilot, 12 weeks', status: 'signed', signedOn: '2026-11-21' },
  invoices: [
    { number: 'INV-1', description: 'Signing', amountCents: 1500000, status: 'paid', dueOn: '2026-11-21', sentOn: '2026-11-21', paidOn: '2026-11-30', overdue: false },
    { number: 'INV-2', description: 'Test complete', amountCents: 1500050, status: 'sent', dueOn: '2026-01-01', sentOn: '2025-12-15', paidOn: null, overdue: true },
    { number: 'INV-3', description: 'Go live + 30 days', amountCents: 1000000, status: 'planned', dueOn: null, sentOn: null, paidOn: null, overdue: false },
  ],
  totals: { invoicedCents: 3000050, paidCents: 1500000, outstandingCents: 1500050, overdueCount: 1 },
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<BillingScreen />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const rows = () => Array.from(container.querySelectorAll('[data-testid="invoice"]')) as HTMLElement[];

beforeEach(() => mockGet.mockResolvedValue(DATA));
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP3.1 BillingScreen', () => {
  it('money formats as whole dollars, or with cents when there are some', () => {
    expect(fmtMoney(1500000)).toBe('$15,000');
    expect(fmtMoney(1500050)).toBe('$15,000.50');
    expect(fmtMoney(0)).toBe('$0');
  });

  it('cards: signed with day and term; invoiced with milestone count; paid with the overdue count', async () => {
    await render();
    expect(q('[data-testid="billing-contract"]')!.textContent).toContain('Signed');
    expect(q('[data-testid="billing-contract"]')!.textContent).toContain('pilot, 12 weeks');
    expect(q('[data-testid="billing-invoiced"]')!.textContent).toContain('$30,000.50');
    expect(q('[data-testid="billing-invoiced"]')!.textContent).toContain('2 of 3 milestones');
    expect(q('[data-testid="billing-paid"]')!.textContent).toContain('$15,000');
    expect(q('[data-testid="billing-paid"]')!.textContent).toContain('1 overdue');
  });

  it('one row per invoice with money, due day and status in words', async () => {
    await render();
    const r = rows();
    expect(r).toHaveLength(3);
    expect(r[0].textContent).toMatch(/Signing.*\$15,000.*Paid/);
    expect(r[1].textContent).toContain('Overdue');
    expect(r[2].textContent).toContain('To be set');
    expect(r[2].textContent).toContain('Not invoiced');
  });

  it('an unsigned contract, nothing invoiced, and an error each say so plainly', async () => {
    mockGet.mockResolvedValueOnce({ contract: { title: 'Pilot', term: null, status: 'unsigned', signedOn: null }, invoices: [], totals: { invoicedCents: 0, paidCents: 0, outstandingCents: 0, overdueCount: 0 } });
    await render();
    expect(q('[data-testid="billing-contract"]')!.textContent).toContain('Not signed yet');
    expect(q('[data-testid="billing-empty"]')).not.toBeNull();
    expect(q('[data-testid="billing-paid"]')!.textContent).toContain('Nothing overdue');
    act(() => root?.unmount()); container.remove();
    mockGet.mockRejectedValueOnce(new Error('500'));
    await render();
    expect(q('[data-testid="billing-error"]')).not.toBeNull();
  });
});
