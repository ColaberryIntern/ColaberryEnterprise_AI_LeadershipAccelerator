import { ProviderPublishError } from '../publishing/socialProviderAdapter';
import { makeSocialHttp, oauthError, type SocialHttp } from '../publishing/socialHttp';
import { expiryAfter, makeRefreshingTokenGetter, vaultTokenStore, type RenewedTokens } from './refreshingToken';

/**
 * xToken - an X OAuth 2.0 access token valid NOW.
 *
 * X access tokens live two hours and X ROTATES the refresh token on every renewal, so the
 * replacement is stored before the access token (refreshingToken explains the order).
 * The app is a confidential client: the renewal authenticates with HTTP Basic
 * (X_OAUTH_CLIENT_ID : X_OAUTH_CLIENT_SECRET) at https://api.x.com/2/oauth2/token, the same
 * endpoint and auth the connect flow (oauth/providers/x.ts) uses for the code exchange.
 *
 * A dead refresh token: X answers 400 with `invalid_request` ("Value passed for the token was
 * invalid") rather than the standard `invalid_grant`, so both - and `unauthorized_client`, and a
 * 401 - mean "the grant is gone" here. The request body is fixed, so a 400 cannot be our bug.
 * `invalid_client` is the exception: that is this server's app credentials, not the account.
 */

const TOKEN_URL = 'https://api.x.com/2/oauth2/token';
const GRANT_GONE = new Set(['invalid_grant', 'invalid_request', 'unauthorized_client']);

export interface XRenewConfig { clientId: string; clientSecret: string }

export function makeXRenew(
  config: () => XRenewConfig | null,
  http: SocialHttp,
  now: () => Date,
): (refreshToken: string) => Promise<RenewedTokens> {
  return async (refreshToken) => {
    const cfg = config();
    if (!cfg) throw new ProviderPublishError('X is not configured on this server (X_OAUTH_CLIENT_ID / X_OAUTH_CLIENT_SECRET).', true, 'x_not_configured', null);
    const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf8').toString('base64');
    const res = await http({
      method: 'POST',
      url: TOKEN_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: cfg.clientId }).toString(),
    });
    const { reason } = oauthError(res.body);
    if (res.status >= 400) {
      if (reason === 'invalid_client') {
        // Our app credentials, not the account's grant: reconnecting would not help.
        throw new ProviderPublishError('X rejected this server\'s app credentials (X_OAUTH_CLIENT_ID / X_OAUTH_CLIENT_SECRET).', true, 'x_client_rejected', res.status);
      }
      if (res.status === 401 || (res.status === 400 && reason !== null && GRANT_GONE.has(reason))) {
        throw new ProviderPublishError('X no longer accepts this account\'s sign-in. Reconnect the X account on the Brands page.', true, 'auth_failed', res.status);
      }
      const transient = res.status === 429 || res.status >= 500;
      throw new ProviderPublishError(`X refused to renew the sign-in (HTTP ${res.status}).`, !transient, reason ?? `http_${res.status}`, res.status);
    }
    const b = res.body as Record<string, unknown>;
    if (typeof b?.access_token !== 'string') throw new ProviderPublishError('X renewed the sign-in but returned no token.', false, 'no_access_token', res.status);
    return {
      accessToken: b.access_token,
      expiresAt: expiryAfter(now(), b.expires_in),
      refreshToken: typeof b.refresh_token === 'string' && b.refresh_token !== '' ? b.refresh_token : null,
      refreshExpiresAt: null,
    };
  };
}

export function xConfigFromEnv(env: NodeJS.ProcessEnv = process.env): XRenewConfig | null {
  const id = env.X_OAUTH_CLIENT_ID?.trim();
  const secret = env.X_OAUTH_CLIENT_SECRET?.trim();
  return id && secret ? { clientId: id, clientSecret: secret } : null;
}

/** The production getter: vault rows, env config, real HTTP with timeouts. */
export function makeXTokenGetter(): (accountId: string) => Promise<string> {
  const store = vaultTokenStore();
  return makeRefreshingTokenGetter({
    ...store,
    service: 'marketing-x-token',
    renew: makeXRenew(() => xConfigFromEnv(), makeSocialHttp('X'), store.now),
  });
}
