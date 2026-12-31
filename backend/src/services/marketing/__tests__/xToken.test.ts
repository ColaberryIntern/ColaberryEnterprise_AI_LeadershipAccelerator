import { makeRefreshingTokenGetter, REFRESH_MARGIN_MS, type RefreshingTokenDeps } from '../refreshingToken';
import { makeXRenew } from '../xToken';
import type { SocialHttpRequest, SocialHttpResponse } from '../../publishing/socialHttp';

/**
 * The X token getter: a stored token is used while good; otherwise renewed with HTTP Basic, the
 * ROTATED refresh token is stored before the access token, and a dead grant marks the account
 * for reconnection instead of retrying forever.
 */

const NOW = new Date('2026-12-30T15:00:00Z');

function harness(over: { response?: SocialHttpResponse; expiresAt?: Date | null; saveRefreshFails?: boolean } = {}) {
  const writes: string[] = [];
  const marked: string[] = [];
  const requests: SocialHttpRequest[] = [];
  let refreshStored = 'refresh-1';
  const d: RefreshingTokenDeps = {
    service: 'test-x-token',
    readAccess: async () => ({ token: 'stored-token', expiresAt: over.expiresAt === undefined ? new Date(NOW.getTime() + 60 * 60_000) : over.expiresAt }),
    readRefresh: async () => refreshStored,
    saveAccess: async (_id, token, expiresAt) => { writes.push(`access:${token}:${expiresAt?.toISOString()}`); },
    saveRefresh: async (_id, token) => {
      if (over.saveRefreshFails) throw new Error('vault down');
      refreshStored = token; writes.push(`refresh:${token}`);
    },
    markNeedsReconnect: async (id) => { marked.push(id); },
    renew: makeXRenew(
      () => ({ clientId: 'cid', clientSecret: 'shh' }),
      async (req) => { requests.push(req); return over.response ?? { status: 200, headers: {}, body: { access_token: 'new-access', refresh_token: 'refresh-2', expires_in: 7200, token_type: 'bearer' } }; },
      () => NOW,
    ),
    now: () => NOW,
  };
  return { get: makeRefreshingTokenGetter(d), writes, marked, requests, refresh: () => refreshStored };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

describe('X token getter', () => {
  it('returns the stored token while it is good, with no call to X', async () => {
    const h = harness();
    expect(await h.get('acct')).toBe('stored-token');
    expect(h.requests).toHaveLength(0);
  });

  it('renews inside the margin with HTTP Basic; the secret is never in the body', async () => {
    const h = harness({ expiresAt: new Date(NOW.getTime() + REFRESH_MARGIN_MS - 1000) });
    expect(await h.get('acct')).toBe('new-access');
    const req = h.requests[0];
    expect(req.url).toBe('https://api.x.com/2/oauth2/token');
    expect(req.headers.Authorization).toBe(`Basic ${Buffer.from('cid:shh').toString('base64')}`);
    expect(String(req.body)).toContain('grant_type=refresh_token');
    expect(String(req.body)).toContain('refresh_token=refresh-1');
    expect(String(req.body)).not.toContain('shh');
  });

  it('ROTATION: stores the new refresh token, BEFORE the access token', async () => {
    const h = harness({ expiresAt: null });
    await h.get('acct');
    expect(h.writes).toEqual(['refresh:refresh-2', `access:new-access:${new Date(NOW.getTime() + 7_200_000).toISOString()}`]);
    expect(h.refresh()).toBe('refresh-2');
  });

  it('if storing the rotated refresh token fails, the access token is not written and the error surfaces', async () => {
    const h = harness({ expiresAt: null, saveRefreshFails: true });
    await expect(h.get('acct')).rejects.toThrow('vault down');
    expect(h.writes).toHaveLength(0);
  });

  it('two concurrent publishes share ONE renewal - a second would spend the rotated token', async () => {
    const h = harness({ expiresAt: null });
    expect(await Promise.all([h.get('acct'), h.get('acct')])).toEqual(['new-access', 'new-access']);
    expect(h.requests).toHaveLength(1);
  });

  it.each([
    ['invalid_request (what X sends for a dead refresh token)', { status: 400, headers: {}, body: { error: 'invalid_request', error_description: 'Value passed for the token was invalid.' } }],
    ['invalid_grant', { status: 400, headers: {}, body: { error: 'invalid_grant' } }],
  ])('%s marks the account needs_reconnect and is PERMANENT auth_failed', async (_name, response) => {
    const h = harness({ expiresAt: null, response });
    const err = await h.get('acct').catch((e) => e);
    expect([err.permanent, err.providerCode]).toEqual([true, 'auth_failed']);
    expect(h.marked).toEqual(['acct']);
    expect(h.writes).toHaveLength(0);
  });

  it('5xx and 429 are transient and mark nothing', async () => {
    for (const status of [503, 429]) {
      const h = harness({ expiresAt: null, response: { status, headers: {}, body: '' } });
      const err = await h.get('acct').catch((e) => e);
      expect(err.permanent).toBe(false);
      expect(h.marked).toHaveLength(0);
    }
  });

  it('bad app credentials (invalid_client) are permanent but do NOT blame the account', async () => {
    const h = harness({ expiresAt: null, response: { status: 401, headers: {}, body: { error: 'invalid_client' } } });
    const err = await h.get('acct').catch((e) => e);
    expect([err.permanent, err.providerCode]).toEqual([true, 'x_client_rejected']);
    expect(h.marked).toHaveLength(0);
  });

  it('never logs a token', async () => {
    const h = harness({ expiresAt: null });
    await h.get('acct');
    const logged = JSON.stringify([...(console.log as jest.Mock).mock.calls, ...(console.error as jest.Mock).mock.calls]);
    expect(logged).not.toMatch(/new-access|refresh-1|refresh-2|shh/);
  });

  it('unconfigured server is permanent, naming the variables', async () => {
    const renew = makeXRenew(() => null, async () => { throw new Error('no call expected'); }, () => NOW);
    await expect(renew('r')).rejects.toMatchObject({ permanent: true, providerCode: 'x_not_configured' });
  });
});
