/**
 * The Dec 2026 transition offer card: $105 contract release + $894 year = $999.
 *
 *   1  a member on the transition list sees the offer, with the $999 math spelled out.
 *   2  everyone else does not (older servers omit the flag entirely).
 *   3  the offer button starts an ANNUAL checkout carrying offer=transition, which is
 *      the only thing that makes the server add the release and grant the 50%.
 *   4  a list member already holding the transition credit sees the real amount on the
 *      plain annual card ($999, not $894), so the page never under-states the charge.
 *
 * Same createRoot + act harness as SubscriptionSection.lapsed.test.tsx, inside a router
 * because the Explorer plans view renders a <Link>.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

let mockView: any = null;
const mockStart = jest.fn();

jest.mock('../../../../services/subscriptionApi', () => ({
  __esModule: true,
  fetchSubscription: () => Promise.resolve(mockView),
  startSubscriptionCheckout: (...a: unknown[]) => mockStart(...a),
  cancelSubscription: () => Promise.resolve({ access_until: null }),
  confirmSubscriptionCheckout: () => Promise.resolve(null),
}));
jest.mock('../../../../services/portalEnrollmentApi', () => ({
  __esModule: true,
  formatClassDate: (d: string) => d,
}));
jest.mock('../../../../utils/tracker', () => ({ __esModule: true, trackEvent: () => { /* no-op */ } }));
jest.mock('../../../../utils/oncePerSession', () => ({ __esModule: true, markOncePerSession: () => true }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const SubscriptionSection = require('../SubscriptionSection').default;

const PLANS = [
  { id: 'annual', label: 'Annual', price: 1788, amount_cents: 178800, cadence: 'year', per_month: 149, period_days: 365, blurb: 'Billed once a year.' },
  { id: 'monthly', label: 'Monthly', price: 199, amount_cents: 19900, cadence: 'month', per_month: 199, period_days: 30, blurb: 'Billed every month.' },
];

async function render(view: any): Promise<{ host: HTMLDivElement; cleanup: () => void }> {
  mockView = { plans: PLANS, needs_subscription: true, subscription: null, ...view };
  const host = document.createElement('div');
  document.body.appendChild(host);
  let root: Root;
  await act(async () => { root = createRoot(host); root.render(<MemoryRouter><SubscriptionSection /></MemoryRouter>); });
  await act(async () => { await Promise.resolve(); });
  return { host, cleanup: () => { act(() => { root.unmount(); }); host.remove(); } };
}

beforeEach(() => {
  mockStart.mockReset();
  mockStart.mockResolvedValue({ payment_link: 'https://example.test/pay', plan: 'annual', amount: 999 });
  (window as any).open = jest.fn(() => ({ document: { write: () => undefined }, close: () => undefined }));
});

describe('transition offer card', () => {
  it('shows the $999 offer to a member on the transition list', async () => {
    const r = await render({ transition_offer_eligible: true });
    const card = r.host.querySelector('[data-testid="transition-offer"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toMatch(/\$105 contract release \+ \$894 for the year = \$999/);
    expect(card!.textContent).toMatch(/Take the \$999 offer/);
    r.cleanup();
  });

  it('is hidden for everyone else, including older servers that omit the flag', async () => {
    const r1 = await render({ transition_offer_eligible: false });
    expect(r1.host.querySelector('[data-testid="transition-offer"]')).toBeNull();
    r1.cleanup();
    const r2 = await render({});
    expect(r2.host.querySelector('[data-testid="transition-offer"]')).toBeNull();
    r2.cleanup();
  });

  it('starts an annual checkout carrying offer=transition', async () => {
    const r = await render({ transition_offer_eligible: true });
    const btn = r.host.querySelector('[data-testid="transition-offer"] button') as HTMLButtonElement;
    await act(async () => { btn.click(); });
    expect(mockStart).toHaveBeenCalledWith('annual', 'transition');
    r.cleanup();
  });

  it('a plain annual card shows the release when it will be charged', async () => {
    const r = await render({
      transition_offer_eligible: true, has_alumni_credit: true, annual_surcharge_cents: 10500,
      available_credit_cents: 89400, credit_cents_by_plan: { annual: 89400, monthly: 0 },
    });
    expect(r.host.textContent).toMatch(/You pay \$999 today/);
    expect(r.host.textContent).toMatch(/\+\$105 contract release/);
    r.cleanup();
  });
});
