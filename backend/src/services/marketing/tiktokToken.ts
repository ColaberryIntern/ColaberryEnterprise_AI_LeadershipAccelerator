import { ProviderPublishError } from '../publishing/socialProviderAdapter';
import { makeSocialHttp, oauthError, type SocialHttp } from '../publishing/socialHttp';
import { expiryAfter, makeRefreshingTokenGetter, vaultTokenStore, type RenewedTokens } from './refreshingToken';

/**
 * tiktokToken - a TikTok access token valid NOW.
 *
 * TikTok access tokens live 24 hours; the refresh token lives 365 days and "may be replaced on
 * every refresh", so a returned refresh token is stored before the access token (see
 * refreshingToken). Renewal: POST https://open.tiktokapis.com/v2/oauth/token/ with client_key /
 * client_secret (TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET) and grant_type=refresh_token.
 *
 * Like every TikTok endpoint it can fail with HTTP 200 and an error in the body (the connect flow
 * hit exactly that), so the body is checked whatever the status. `invalid_grant` - the refresh
 * token is expired or revoked - means the grant is gone: reconnect.
 */

const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const GRANT_GONE = new Set(['invalid_grant', 'access_token_invalid', 'unauthorized_client']);

export interface TiktokRenewConfig { clientKey: string; clientSecret: string }

export function makeTiktokRenew(
  config: () => TiktokRenewConfig | null,
  http: SocialHttp,
  now: () => Date,
): (refreshToken: string) => Promise<RenewedTokens> {
  return async (refreshToken) => {
    const cfg = config();
    if (!cfg) throw new ProviderPublishError('TikTok is not configured on this server (TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET).', true, 'tiktok_not_configured', null);
    const res = await http({
      method: 'POST',
      url: TOKEN_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: cfg.clientKey,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    const { reason } = oauthError(res.body);
    const b = (res.body ?? {}) as Record<string, unknown>;
    if (res.status >= 400 || reason !== null || typeof b.access_token !== 'string') {
      if (reason !== null && GRANT_GONE.has(reason)) {
        throw new ProviderPublishError('TikTok no longer accepts this account\'s sign-in. Reconnect the TikTok account on the Brands page.', true, 'auth_failed', res.status);
      }
      const transient = res.status === 429 || res.status >= 500 || (res.status < 400 && reason === null);
      throw new ProviderPublishError(
        reason ? `TikTok refused to renew the sign-in (${reason}).` : `TikTok refused to renew the sign-in (HTTP ${res.status}).`,
        !transient,
        reason ?? (res.status < 400 ? 'no_access_token' : `http_${res.status}`),
        res.status,
      );
    }
    return {
      accessToken: b.access_token,
      expiresAt: expiryAfter(now(), b.expires_in),
      refreshToken: typeof b.refresh_token === 'string' && b.refresh_token !== '' ? b.refresh_token : null,
      refreshExpiresAt: expiryAfter(now(), b.refresh_expires_in),
    };
  };
}

export function tiktokConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TiktokRenewConfig | null {
  const key = env.TIKTOK_CLIENT_KEY?.trim();
  const secret = env.TIKTOK_CLIENT_SECRET?.trim();
  return key && secret ? { clientKey: key, clientSecret: secret } : null;
}

/** The production getter: vault rows, env config, real HTTP with timeouts. */
export function makeTiktokTokenGetter(): (accountId: string) => Promise<string> {
  const store = vaultTokenStore();
  return makeRefreshingTokenGetter({
    ...store,
    service: 'marketing-tiktok-token',
    renew: makeTiktokRenew(() => tiktokConfigFromEnv(), makeSocialHttp('TikTok'), store.now),
  });
}
