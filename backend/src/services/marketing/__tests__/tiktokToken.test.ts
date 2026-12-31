import { makeRefreshingTokenGetter, type RefreshingTokenDeps } from '../refreshingToken';
import { makeTiktokRenew } from '../tiktokToken';
import type { SocialHttpRequest, SocialHttpResponse } from '../../publishing/socialHttp';

/**
 * The TikTok token getter: renews with client_key / client_secret, keeps a replaced refresh
 * token, and reads TikTok's errors from the BODY too (it fails with HTTP 200).
 */

const NOW = new Date('2026-12-30T15:00:00Z');

function harness(response?: SocialHttpResponse, expiresAt: Date | null = null) {
  const writes: string[] = [];
  const marked: string[] = [];
  const requests: SocialHttpRequest[] = [];
  const d: RefreshingTokenDeps = {
    service: 'test-tiktok-token',
    readAccess: async () => ({ token: 'stored-token', expiresAt }),
    readRefresh: async () => 'refresh-1',
    saveAccess: async (_id, token, at) => { writes.push(`access:${token}:${at?.toISOString()}`); },
    saveRefresh: async (_id, token, at) => { writes.push(`refresh:${token}:${at?.toISOString()}`); },
    markNeedsReconnect: async (id) => { marked.push(id); },
    renew: makeTiktokRenew(
      () => ({ clientKey: 'ck', clientSecret: 'cs' }),
      async (req) => {
        requests.push(req);
        return response ?? { status: 200, headers: {}, body: { access_token: 'act.new', expires_in: 86400, refresh_token: 'rft.new', refresh_expires_in: 31536000, open_id: 'o1', scope: 'video.publish' } };
      },
      () => NOW,
    ),
    now: () => NOW,
  };
  return { get: makeRefreshingTokenGetter(d), writes, marked, requests };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('TikTok token getter', () => {
  it('uses a stored token that is still good', async () => {
    const h = harness(undefined, new Date(NOW.getTime() + 12 * 3600_000));
    expect(await h.get('acct')).toBe('stored-token');
    expect(h.requests).toHaveLength(0);
  });

  it('renews with client_key/client_secret and grant_type=refresh_token, storing the replaced refresh token first', async () => {
    const h = harness();
    expect(await h.get('acct')).toBe('act.new');
    const body = new URLSearchParams(String(h.requests[0].body));
    expect(h.requests[0].url).toBe('https://open.tiktokapis.com/v2/oauth/token/');
    expect(Object.fromEntries(body)).toEqual({ client_key: 'ck', client_secret: 'cs', grant_type: 'refresh_token', refresh_token: 'refresh-1' });
    expect(h.writes).toEqual([
      `refresh:rft.new:${new Date(NOW.getTime() + 31_536_000_000).toISOString()}`,
      `access:act.new:${new Date(NOW.getTime() + 86_400_000).toISOString()}`,
    ]);
  });

  it('an unchanged refresh token is not rewritten', async () => {
    const h = harness({ status: 200, headers: {}, body: { access_token: 'act.new', expires_in: 86400, refresh_token: 'refresh-1' } });
    await h.get('acct');
    expect(h.writes).toEqual([`access:act.new:${new Date(NOW.getTime() + 86_400_000).toISOString()}`]);
  });

  it('invalid_grant - even on HTTP 200 - marks needs_reconnect and is PERMANENT auth_failed', async () => {
    const h = harness({ status: 200, headers: {}, body: { error: 'invalid_grant', error_description: 'Refresh token is invalid or expired.', log_id: 'l1' } });
    const err = await h.get('acct').catch((e) => e);
    expect([err.permanent, err.providerCode]).toEqual([true, 'auth_failed']);
    expect(h.marked).toEqual(['acct']);
    expect(h.writes).toHaveLength(0);
  });

  it('5xx and 429 are transient; a 200 with no token is transient too', async () => {
    for (const r of [{ status: 500, headers: {}, body: '' }, { status: 429, headers: {}, body: '' }, { status: 200, headers: {}, body: {} }]) {
      const h = harness(r);
      const err = await h.get('acct').catch((e) => e);
      expect(err.permanent).toBe(false);
      expect(h.marked).toHaveLength(0);
    }
  });

  it('unconfigured server is permanent, naming the variables', async () => {
    const renew = makeTiktokRenew(() => null, async () => { throw new Error('no call expected'); }, () => NOW);
    await expect(renew('r')).rejects.toMatchObject({ permanent: true, providerCode: 'tiktok_not_configured' });
  });
});
