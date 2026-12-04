import {
  isPaymentsOutage, noteCheckoutOutage, CHECKOUT_OUTAGE_WINDOW_MS, PAYMENTS_UNAVAILABLE_MESSAGE, OutageAlertDeps,
} from '../checkoutOutage';
import { PaySimpleError } from '../../paysimpleErrors';

const NOW = Date.UTC(2026, 11, 3, 23, 30);

function fakeDeps(lastSentAt: number | null, over: Partial<OutageAlertDeps> = {}) {
  const state = { last: lastSentAt, sent: [] as string[] };
  const deps: OutageAlertDeps = {
    getLastSentAt: async () => state.last,
    claim: async (t) => { state.last = t; },
    send: async (to) => { state.sent.push(to); },
    recipients: () => 'ali@colaberry.com, taiwo@colaberry.com',
    ...over,
  };
  return { deps, state };
}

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

describe('noteCheckoutOutage', () => {
  it('alerts every recipient the first time', async () => {
    const { deps, state } = fakeDeps(null);
    expect(await noteCheckoutOutage(NOW, deps)).toBe('sent');
    expect(state.sent).toEqual(['ali@colaberry.com', 'taiwo@colaberry.com']);
    expect(state.last).toBe(NOW);
  });

  it('stays quiet inside the 6-hour window (idempotent across repeated failures)', async () => {
    const { deps, state } = fakeDeps(null);
    await noteCheckoutOutage(NOW, deps);
    expect(await noteCheckoutOutage(NOW + 60_000, deps)).toBe('suppressed');
    expect(await noteCheckoutOutage(NOW + CHECKOUT_OUTAGE_WINDOW_MS - 1, deps)).toBe('suppressed');
    expect(state.sent).toHaveLength(2); // the first alert's two recipients only
  });

  it('alerts again once the window has passed', async () => {
    const { deps, state } = fakeDeps(NOW - CHECKOUT_OUTAGE_WINDOW_MS);
    expect(await noteCheckoutOutage(NOW, deps)).toBe('sent');
    expect(state.sent).toHaveLength(2);
  });

  it('never throws when the email fails, and still holds the window so it does not spam', async () => {
    const { deps, state } = fakeDeps(null, { send: async () => { throw new Error('smtp down'); } });
    await expect(noteCheckoutOutage(NOW, deps)).resolves.toBe('failed');
    expect(state.last).toBe(NOW);
  });

  it('never throws when the settings read fails, and sends nothing', async () => {
    const { deps, state } = fakeDeps(null, { getLastSentAt: async () => { throw new Error('db down'); } });
    await expect(noteCheckoutOutage(NOW, deps)).resolves.toBe('failed');
    expect(state.sent).toHaveLength(0);
  });

  it('handles an empty recipient list without failing', async () => {
    const { deps, state } = fakeDeps(null, { recipients: () => ' , ' });
    expect(await noteCheckoutOutage(NOW, deps)).toBe('sent');
    expect(state.sent).toHaveLength(0);
  });
});
