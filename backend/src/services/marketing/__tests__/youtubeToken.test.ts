import { makeYoutubeTokenGetter, needsRefresh, REFRESH_MARGIN_MS, type YoutubeTokenDeps } from '../youtubeToken';
import type { YoutubeHttpResponse } from '../../publishing/youtubeHttp';

/**
 * The YouTube token getter: a stored token is used while it is good, renewed from the refresh
 * token when it is not, and a revoked grant marks the channel for reconnection rather than
 * retrying forever.
 */

const NOW = new Date('2026-12-22T15:00:00Z');

function deps(over: Partial<YoutubeTokenDeps> & { tokenResponse?: YoutubeHttpResponse; expiresAt?: Date | null } = {}) {
  const saved: Array<{ token: string; expiresAt: Date | null }> = [];
  const marked: string[] = [];
  const posts: string[] = [];
  const d: YoutubeTokenDeps = {
    readAccess: async () => ({ token: 'stored-token', expiresAt: over.expiresAt === undefined ? new Date(NOW.getTime() + 30 * 60_000) : over.expiresAt }),
    readRefresh: async () => 'refresh-1',
    saveAccess: async (_id, token, expiresAt) => { saved.push({ token, expiresAt }); },
    markNeedsReconnect: async (id) => { marked.push(id); },
    config: () => ({ clientId: 'cid', clientSecret: 'secret' }),
    http: async (req) => {
      posts.push(String(req.body));
      return over.tokenResponse ?? { status: 200, headers: {}, body: { access_token: 'new-token', expires_in: 3599 } };
    },
    now: () => NOW,
    ...over,
  };
  return { d, saved, marked, posts };
}

describe('needsRefresh', () => {
  it('refreshes inside the margin and when expiry is unknown; not before', () => {
    expect(needsRefresh(new Date(NOW.getTime() + REFRESH_MARGIN_MS + 1000), NOW)).toBe(false);
    expect(needsRefresh(new Date(NOW.getTime() + REFRESH_MARGIN_MS - 1000), NOW)).toBe(true);
    expect(needsRefresh(new Date(NOW.getTime() - 1), NOW)).toBe(true);
    expect(needsRefresh(null, NOW)).toBe(true);
  });
});

describe('makeYoutubeTokenGetter', () => {
  it('returns the stored token while it is still good, with no call to Google', async () => {
    const t = deps();
    expect(await makeYoutubeTokenGetter(t.d)('acct')).toBe('stored-token');
    expect(t.posts).toHaveLength(0);
  });

  it('renews an expired token, saves it with its new expiry, and returns it', async () => {
    const t = deps({ expiresAt: new Date(NOW.getTime() - 60_000) });
    expect(await makeYoutubeTokenGetter(t.d)('acct')).toBe('new-token');
    expect(t.saved).toEqual([{ token: 'new-token', expiresAt: new Date(NOW.getTime() + 3599_000) }]);
    expect(t.posts[0]).toContain('grant_type=refresh_token');
    expect(t.posts[0]).toContain('refresh_token=refresh-1');
  });

  it('two concurrent publishes for one channel share ONE refresh', async () => {
    const t = deps({ expiresAt: null });
    const get = makeYoutubeTokenGetter(t.d);
    const [a, b] = await Promise.all([get('acct'), get('acct')]);
    expect([a, b]).toEqual(['new-token', 'new-token']);
    expect(t.posts).toHaveLength(1);
  });

  it('a revoked grant marks the channel needs_reconnect and is PERMANENT', async () => {
    const t = deps({ expiresAt: null, tokenResponse: { status: 400, headers: {}, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } });
    const err = await makeYoutubeTokenGetter(t.d)('acct').catch((e) => e);
    expect(err.permanent).toBe(true);
    expect(err.providerCode).toBe('auth_failed');
    expect(t.marked).toEqual(['acct']);
    expect(t.saved).toHaveLength(0);
  });

  it('Google unavailable is TRANSIENT and writes nothing', async () => {
    const t = deps({ expiresAt: null, tokenResponse: { status: 503, headers: {}, body: { message: 'down' } } });
    const err = await makeYoutubeTokenGetter(t.d)('acct').catch((e) => e);
    expect(err.permanent).toBe(false);
    expect(t.saved).toHaveLength(0);
    expect(t.marked).toHaveLength(0);
  });

  it('missing client config is PERMANENT and names the variables', async () => {
    const t = deps({ expiresAt: null, config: () => null });
    const err = await makeYoutubeTokenGetter(t.d)('acct').catch((e) => e);
    expect(err.permanent).toBe(true);
    expect(err.message).toContain('YOUTUBE_OAUTH_CLIENT_ID');
    expect(t.posts).toHaveLength(0);
  });

  it('a failed refresh does not poison the next attempt (single-flight entry is cleared)', async () => {
    let fail = true;
    const t = deps({ expiresAt: null });
    t.d.http = async () => (fail ? { status: 503, headers: {}, body: {} } : { status: 200, headers: {}, body: { access_token: 'later', expires_in: 3600 } });
    const get = makeYoutubeTokenGetter(t.d);
    await get('acct').catch(() => undefined);
    fail = false;
    expect(await get('acct')).toBe('later');
  });

  it('never logs the token or the refresh token', async () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const t = deps({ expiresAt: null });
    await makeYoutubeTokenGetter(t.d)('acct');
    const logged = spy.mock.calls.map((c) => String(c[0])).join('\n');
    spy.mockRestore();
    expect(logged).toContain('youtube_token_refreshed');
    expect(logged).not.toContain('new-token');
    expect(logged).not.toContain('refresh-1');
  });
});
