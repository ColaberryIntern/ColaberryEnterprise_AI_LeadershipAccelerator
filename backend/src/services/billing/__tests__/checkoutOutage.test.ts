import {
  isPaymentsOutage, noteCheckoutOutage, outageAlertText, parseSentSetting,
  CHECKOUT_OUTAGE_WINDOW_MS, MAX_ALERTS_PER_WINDOW, ANONYMOUS_BUYER_KEY, PAYMENTS_UNAVAILABLE_MESSAGE,
  OutageAlertDeps, OutageBuyer, SentLedger,
} from '../checkoutOutage';
import { PaySimpleError } from '../../paysimpleErrors';

const NOW = Date.UTC(2026, 11, 3, 23, 30);
const buyer = (n: number): OutageBuyer => ({ enrollmentId: `enr-${n}`, name: `Buyer ${n}`, email: `b${n}@example.com`, plan: 'annual' });

function fakeDeps(initial: SentLedger = {}, over: Partial<OutageAlertDeps> = {}) {
  const state = { ledger: { ...initial } as SentLedger, sent: [] as Array<{ to: string; title: string; description: string }> };
  const deps: OutageAlertDeps = {
    getSent: async () => ({ ...state.ledger }),
    saveSent: async (s) => { state.ledger = { ...s }; },
    send: async (to, title, description) => { state.sent.push({ to, title, description }); },
    recipients: () => 'ali@colaberry.com, taiwo@colaberry.com',
    ...over,
  };
  return { deps, state };
}

beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('isPaymentsOutage', () => {
  it('treats the Cloudflare block page as an outage, not a credentials problem', () => {
    expect(isPaymentsOutage(new PaySimpleError('PaySimple API error 403: Sorry, you have been blocked ... Cloudflare', 'AuthError', 403))).toBe(true);
  });
  it('treats an ordinary 403 (bad credentials) as NOT an outage', () => {
    expect(isPaymentsOutage(new PaySimpleError('PaySimple API error 403: {"Meta":{}}', 'AuthError', 403))).toBe(false);
  });
  it('treats timeouts, 5xx and network failures as outages', () => {
    expect(isPaymentsOutage(new PaySimpleError('timed out', 'TimeoutError'))).toBe(true);
    expect(isPaymentsOutage(new PaySimpleError('PaySimple API error 503', 'UpstreamUnavailable', 503))).toBe(true);
    expect(isPaymentsOutage(Object.assign(new Error('connect'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isPaymentsOutage(new TypeError('fetch failed'))).toBe(true);
  });
  it('treats validation errors and unknown errors as NOT outages', () => {
    expect(isPaymentsOutage(new PaySimpleError('PaySimple API error 400', 'ValidationError', 400))).toBe(false);
    expect(isPaymentsOutage(new Error('boom'))).toBe(false);
    expect(isPaymentsOutage(undefined)).toBe(false);
  });
});

describe('the buyer message', () => {
  it('names who to contact, says nothing was charged, and carries no upstream detail', () => {
    expect(PAYMENTS_UNAVAILABLE_MESSAGE).toMatch(/taiwo@colaberry\.com/);
    expect(PAYMENTS_UNAVAILABLE_MESSAGE).toMatch(/Nothing was charged/);
    expect(PAYMENTS_UNAVAILABLE_MESSAGE).not.toMatch(/PaySimple|Cloudflare|403|free/i);
  });
});

describe('outageAlertText', () => {
  it('names the buyer, their email, plan and enrollment, and says what to do', () => {
    const { title, description } = outageAlertText(buyer(1));
    expect(title).toBe('Checkout is down: Buyer 1 could not pay');
    expect(description).toMatch(/Buyer 1 \(b1@example\.com\)/);
    expect(description).toMatch(/annual/);
    expect(description).toMatch(/enr-1/);
    expect(description).toMatch(/send them a PaySimple invoice/);
  });
  it('still reads cleanly with no name or email', () => {
    const { title, description } = outageAlertText({ enrollmentId: 'enr-x', name: null, email: null, plan: 'monthly' });
    expect(title).toBe('Checkout is down: a member could not pay');
    expect(description.startsWith('A member just tried')).toBe(true);
    expect(description).not.toMatch(/\(\)|null|undefined/);
  });
  it('keeps the anonymous wording when no buyer is known', () => {
    expect(outageAlertText(null).title).toBe('Checkout is down: buyers cannot pay');
  });
});

describe('parseSentSetting', () => {
  it('reads the original { last_sent_at } shape as the anonymous key (no migration needed)', () => {
    expect(parseSentSetting({ last_sent_at: '2026-12-05T01:24:25.373Z' })).toEqual({ [ANONYMOUS_BUYER_KEY]: Date.parse('2026-12-05T01:24:25.373Z') });
  });
  it('reads per-buyer entries and drops junk', () => {
    expect(parseSentSetting({ sent: { 'enr-1': '2026-12-04T10:00:00Z', bad: 'not a date' } })).toEqual({ 'enr-1': Date.parse('2026-12-04T10:00:00Z') });
    expect(parseSentSetting(null)).toEqual({});
    expect(parseSentSetting('x')).toEqual({});
  });
});

describe('noteCheckoutOutage', () => {
  it('alerts every recipient the first time, naming the buyer', async () => {
    const { deps, state } = fakeDeps();
    expect(await noteCheckoutOutage(NOW, deps, buyer(1))).toBe('sent');
    expect(state.sent.map((s) => s.to)).toEqual(['ali@colaberry.com', 'taiwo@colaberry.com']);
    expect(state.sent[0].title).toMatch(/Buyer 1/);
    expect(state.ledger).toEqual({ 'enr-1': NOW });
  });

  it('a second, different buyer in the same window gets their own alert (the Dec 4 gap)', async () => {
    const { deps, state } = fakeDeps();
    await noteCheckoutOutage(NOW, deps, buyer(1));
    expect(await noteCheckoutOutage(NOW + 60_000, deps, buyer(2))).toBe('sent');
    expect(state.sent.map((s) => s.title)).toEqual([
      'Checkout is down: Buyer 1 could not pay', 'Checkout is down: Buyer 1 could not pay',
      'Checkout is down: Buyer 2 could not pay', 'Checkout is down: Buyer 2 could not pay',
    ]);
  });

  it('the same buyer retrying stays quiet inside the window (idempotent)', async () => {
    const { deps, state } = fakeDeps();
    await noteCheckoutOutage(NOW, deps, buyer(1));
    expect(await noteCheckoutOutage(NOW + 60_000, deps, buyer(1))).toBe('suppressed');
    expect(await noteCheckoutOutage(NOW + CHECKOUT_OUTAGE_WINDOW_MS - 1, deps, buyer(1))).toBe('suppressed');
    expect(state.sent).toHaveLength(2);
  });

  it('alerts the same buyer again once the window has passed, and prunes expired entries', async () => {
    const { deps, state } = fakeDeps({ 'enr-1': NOW - CHECKOUT_OUTAGE_WINDOW_MS, 'enr-old': NOW - 10 * CHECKOUT_OUTAGE_WINDOW_MS });
    expect(await noteCheckoutOutage(NOW, deps, buyer(1))).toBe('sent');
    expect(state.ledger).toEqual({ 'enr-1': NOW });
  });

  it(`caps a big outage at ${MAX_ALERTS_PER_WINDOW} alerts per window`, async () => {
    const { deps, state } = fakeDeps();
    for (let i = 1; i <= MAX_ALERTS_PER_WINDOW; i++) expect(await noteCheckoutOutage(NOW + i, deps, buyer(i))).toBe('sent');
    expect(await noteCheckoutOutage(NOW + 100, deps, buyer(99))).toBe('suppressed');
    expect(state.sent).toHaveLength(MAX_ALERTS_PER_WINDOW * 2);
  });

  it('a legacy anonymous alert in the window does not hide a named buyer', async () => {
    const { deps } = fakeDeps(parseSentSetting({ last_sent_at: new Date(NOW - 60_000).toISOString() }));
    expect(await noteCheckoutOutage(NOW, deps, buyer(1))).toBe('sent');
  });

  it('with no buyer, keeps the original one-anonymous-alert-per-window behavior', async () => {
    const { deps, state } = fakeDeps();
    expect(await noteCheckoutOutage(NOW, deps)).toBe('sent');
    expect(await noteCheckoutOutage(NOW + 1, deps)).toBe('suppressed');
    expect(state.ledger).toEqual({ [ANONYMOUS_BUYER_KEY]: NOW });
  });

  it('logs every attempt with the enrollment id but never the email', async () => {
    const warn = console.warn as jest.Mock;
    const { deps } = fakeDeps({ 'enr-1': NOW });
    await noteCheckoutOutage(NOW + 1, deps, buyer(1)); // suppressed, still logged
    const line = warn.mock.calls.map((c) => String(c[0])).find((s) => s.includes('checkout_outage_buyer'))!;
    expect(line).toMatch(/enr-1/);
    expect(line).not.toMatch(/b1@example\.com/);
  });

  it('never throws when the email fails, and still holds the window so it does not spam', async () => {
    const { deps, state } = fakeDeps({}, { send: async () => { throw new Error('smtp down'); } });
    await expect(noteCheckoutOutage(NOW, deps, buyer(1))).resolves.toBe('failed');
    expect(state.ledger).toEqual({ 'enr-1': NOW });
  });

  it('never throws when the settings read fails, and sends nothing', async () => {
    const { deps, state } = fakeDeps({}, { getSent: async () => { throw new Error('db down'); } });
    await expect(noteCheckoutOutage(NOW, deps, buyer(1))).resolves.toBe('failed');
    expect(state.sent).toHaveLength(0);
  });

  it('handles an empty recipient list without failing', async () => {
    const { deps, state } = fakeDeps({}, { recipients: () => ' , ' });
    expect(await noteCheckoutOutage(NOW, deps, buyer(1))).toBe('sent');
    expect(state.sent).toHaveLength(0);
  });
});
