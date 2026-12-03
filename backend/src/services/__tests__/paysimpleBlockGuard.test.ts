/**
 * PaySimple block guard. On 2026-12-03 PaySimple's Cloudflare blocked our server and
 * the 20-minute reconcile sweep kept calling into the block. These tests pin:
 *  - only a Cloudflare block page opens the cooldown (a bad-credentials 403 does not);
 *  - background jobs skip during the cooldown, resume after it, and any success closes it;
 *  - apiRequest feeds the guard, so a real 403 page opens it end to end;
 *  - the reconcile window is the last N days, never earlier than the epoch.
 */
import {
  BLOCK_COOLDOWN_MS, backgroundBlockedUntil, isCloudflareBlock, reconcileSince,
  recordPaysimpleResponse, resetPaysimpleBlockGuard, skipForPaysimpleBlock,
} from '../paysimpleBlockGuard';
import { apiRequest } from '../paysimpleService';

const BLOCK_PAGE = '<!DOCTYPE html><title>Attention Required! | Cloudflare</title><h1>Sorry, you have been blocked</h1>';
const realFetch = global.fetch;

beforeEach(() => resetPaysimpleBlockGuard());
afterEach(() => { global.fetch = realFetch; jest.restoreAllMocks(); });

describe('isCloudflareBlock', () => {
  it('matches the Cloudflare block page on a 403', () => {
    expect(isCloudflareBlock(403, BLOCK_PAGE)).toBe(true);
  });
  it('does not match an ordinary 403 (bad credentials) or another status', () => {
    expect(isCloudflareBlock(403, '{"Meta":{"Errors":{"ErrorMessages":[{"Message":"Unauthorized"}]}}}')).toBe(false);
    expect(isCloudflareBlock(500, BLOCK_PAGE)).toBe(false);
    expect(isCloudflareBlock(403, '')).toBe(false);
  });
});

describe('cooldown', () => {
  const t0 = Date.parse('2026-12-03T12:15:00Z');

  it('is closed until a block is seen', () => {
    expect(backgroundBlockedUntil(t0)).toBeNull();
    expect(skipForPaysimpleBlock('test', t0)).toBe(false);
  });

  it('opens on a block, skips background work, and expires after the cooldown', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    recordPaysimpleResponse(403, BLOCK_PAGE, t0);
    expect(backgroundBlockedUntil(t0 + 1000)?.getTime()).toBe(t0 + BLOCK_COOLDOWN_MS);
    expect(skipForPaysimpleBlock('test', t0 + 1000)).toBe(true);
    expect(skipForPaysimpleBlock('test', t0 + BLOCK_COOLDOWN_MS + 1)).toBe(false);
  });

  it('a later block extends the cooldown (boundary: exactly at expiry is open again)', () => {
    recordPaysimpleResponse(403, BLOCK_PAGE, t0);
    recordPaysimpleResponse(403, BLOCK_PAGE, t0 + 60_000);
    expect(backgroundBlockedUntil(t0 + BLOCK_COOLDOWN_MS)).not.toBeNull();
    expect(backgroundBlockedUntil(t0 + 60_000 + BLOCK_COOLDOWN_MS)).toBeNull();
  });

  it('any successful call closes it early; an ordinary error leaves it as is', () => {
    recordPaysimpleResponse(403, BLOCK_PAGE, t0);
    recordPaysimpleResponse(404, 'not found', t0 + 1);
    expect(backgroundBlockedUntil(t0 + 2)).not.toBeNull();
    recordPaysimpleResponse(200, '', t0 + 3);
    expect(backgroundBlockedUntil(t0 + 4)).toBeNull();
  });

  it('is idempotent: recording the same block twice gives the same state', () => {
    recordPaysimpleResponse(403, BLOCK_PAGE, t0);
    const once = backgroundBlockedUntil(t0)?.getTime();
    recordPaysimpleResponse(403, BLOCK_PAGE, t0);
    expect(backgroundBlockedUntil(t0)?.getTime()).toBe(once);
  });
});

describe('apiRequest feeds the guard', () => {
  function respond(status: number, body: string) {
    global.fetch = jest.fn().mockResolvedValue({ ok: status < 300, status, text: async () => body }) as unknown as typeof fetch;
  }

  it('a Cloudflare 403 throws AND opens the cooldown; the logged body is trimmed', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    respond(403, BLOCK_PAGE + 'x'.repeat(5000));
    await expect(apiRequest('GET', '/v4/payment')).rejects.toMatchObject({ status: 403 });
    expect(backgroundBlockedUntil()).not.toBeNull();
    expect(String(err.mock.calls[0][0]).length).toBeLessThan(600);
  });

  it('a success closes it', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    recordPaysimpleResponse(403, BLOCK_PAGE);
    respond(200, '{"Response":[]}');
    await apiRequest('GET', '/v4/payment');
    expect(backgroundBlockedUntil()).toBeNull();
  });
});

describe('reconcileSince', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');

  it('uses the last N days when the epoch is older', () => {
    expect(reconcileSince('2026-06-01', 30, now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });
  it('never goes earlier than the epoch', () => {
    expect(reconcileSince('2026-11-20', 30, now).toISOString()).toBe('2026-11-20T00:00:00.000Z');
  });
  it('falls back to 30 days for a missing, zero or bad lookback, and to the window for a bad epoch', () => {
    expect(reconcileSince('2026-06-01', undefined, now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(reconcileSince('2026-06-01', 0, now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(reconcileSince('2026-06-01', NaN, now).toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(reconcileSince('not a date', 7, now).toISOString()).toBe('2026-11-26T00:00:00.000Z');
  });
});
