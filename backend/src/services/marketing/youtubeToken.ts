import { ProviderPublishError } from '../publishing/socialProviderAdapter';
import { googleError, makeYoutubeHttp, type YoutubeHttp } from '../publishing/youtubeHttp';

/**
 * youtubeToken - a Google access token that is valid NOW, refreshing it when the stored one is
 * expired or about to be.
 *
 * WHY. Google access tokens live one hour. The connect flow stores the access token and the
 * long-lived refresh token (`prompt=consent` guarantees one), but until this module nothing read
 * the refresh token, so a YouTube channel connected at 9:00 could not publish at 10:01. This is
 * the renewal overviewHealth.connectionExpiry assumed an adapter PR would bring.
 *
 * FAILURE MODES, and what each does:
 *   - refresh token revoked / expired (`invalid_grant`): the account is marked needs_reconnect
 *     and a PERMANENT error is thrown. Retrying cannot fix a revoked grant; a person must
 *     reconnect, and the Brands page now says so.
 *   - client id/secret not configured: PERMANENT, naming the variables.
 *   - Google 5xx / 429 / timeout: TRANSIENT. The worker's backoff retries; the stored token is
 *     left untouched so nothing is half-written.
 * Not handled: clock skew beyond REFRESH_MARGIN_MS (a skewed host may use a token Google has
 * already expired; the upload then 401s and the job dead-letters with a clear reason).
 *
 * CONCURRENCY. Two jobs for one channel in the same tick share one refresh (in-process single
 * flight). Across processes both may refresh; Google allows several live access tokens and the
 * last write wins, which is harmless - each written token is valid.
 */

export const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface YoutubeTokenDeps {
  readAccess: (accountId: string) => Promise<{ token: string; expiresAt: Date | null }>;
  readRefresh: (accountId: string) => Promise<string>;
  saveAccess: (accountId: string, token: string, expiresAt: Date | null) => Promise<void>;
  markNeedsReconnect: (accountId: string, errorClass: string) => Promise<void>;
  config: () => { clientId: string; clientSecret: string } | null;
  http: YoutubeHttp;
  now: () => Date;
}

function log(level: 'info' | 'warn' | 'error', event: string, outcome: 'success' | 'failure', context: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'marketing-youtube-token', event, outcome, context });
  if (level === 'error') console.error(line); else console.log(line);
}

export function needsRefresh(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || expiresAt.getTime() - now.getTime() <= REFRESH_MARGIN_MS;
}

async function refresh(accountId: string, deps: YoutubeTokenDeps): Promise<string> {
  const cfg = deps.config();
  if (!cfg) {
    throw new ProviderPublishError('YouTube is not configured on this server (YOUTUBE_OAUTH_CLIENT_ID / YOUTUBE_OAUTH_CLIENT_SECRET).', true, 'youtube_not_configured', null);
  }
  const refreshToken = await deps.readRefresh(accountId);
  const started = Date.now();
  const res = await deps.http({
    method: 'POST',
    url: TOKEN_URL,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  const { reason } = googleError(res.body);
  if (res.status >= 400) {
    log('error', 'youtube_token_refresh_failed', 'failure', { account_id: accountId, http_status: res.status, error_class: reason ?? `http_${res.status}`, duration_ms: Date.now() - started });
    if (reason === 'invalid_grant' || reason === 'unauthorized_client') {
      await deps.markNeedsReconnect(accountId, 'AuthError');
      throw new ProviderPublishError('Google no longer accepts this YouTube channel\'s sign-in. Reconnect the channel on the Brands page.', true, 'auth_failed', res.status);
    }
    const transient = res.status === 429 || res.status >= 500;
    throw new ProviderPublishError(`Google refused to renew the YouTube sign-in (HTTP ${res.status}).`, !transient, reason ?? `http_${res.status}`, res.status);
  }
  const b = res.body as Record<string, unknown>;
  if (typeof b.access_token !== 'string') {
    throw new ProviderPublishError('Google renewed the YouTube sign-in but returned no token.', false, 'no_access_token', res.status);
  }
  const expiresIn = typeof b.expires_in === 'number' ? b.expires_in : Number(b.expires_in);
  const expiresAt = Number.isFinite(expiresIn) ? new Date(deps.now().getTime() + expiresIn * 1000) : null;
  await deps.saveAccess(accountId, b.access_token, expiresAt);
  log('info', 'youtube_token_refreshed', 'success', { account_id: accountId, expires_at: expiresAt?.toISOString() ?? null, duration_ms: Date.now() - started });
  return b.access_token;
}

/** Build a getter. One in-flight refresh per account per getter. */
export function makeYoutubeTokenGetter(deps: YoutubeTokenDeps): (accountId: string) => Promise<string> {
  const inFlight = new Map<string, Promise<string>>();
  return async (accountId) => {
    const current = await deps.readAccess(accountId);
    if (!needsRefresh(current.expiresAt, deps.now())) return current.token;
    const pending = inFlight.get(accountId);
    if (pending) return pending;
    const p = refresh(accountId, deps).finally(() => inFlight.delete(accountId));
    inFlight.set(accountId, p);
    return p;
  };
}

/** The production wiring: channelAccountService for the sealed rows, the youtube connector for config. */
export function defaultYoutubeTokenDeps(): YoutubeTokenDeps {
  return {
    readAccess: async (accountId) => {
      const svc = await import('./channelAccountService');
      const { ConnectorCredential } = await import('../../models');
      const token = await svc.getAccessToken(accountId, 'access_token');
      const row = await ConnectorCredential.findOne({ where: { channel_account_id: accountId, credential_type: 'access_token' } });
      return { token, expiresAt: row?.token_expires_at ?? null };
    },
    readRefresh: async (accountId) => (await import('./channelAccountService')).getAccessToken(accountId, 'refresh_token'),
    saveAccess: async (accountId, token, expiresAt) => {
      await (await import('./channelAccountService')).rotateCredential(accountId, 'access_token', token, expiresAt);
    },
    markNeedsReconnect: async (accountId, errorClass) => {
      const { ChannelAccount } = await import('../../models');
      await ChannelAccount.update(
        { status: 'needs_reconnect', last_health_ok: false, last_health_error_class: errorClass, last_health_check_at: new Date() },
        { where: { id: accountId } },
      );
    },
    config: () => {
      const id = process.env.YOUTUBE_OAUTH_CLIENT_ID?.trim();
      const secret = process.env.YOUTUBE_OAUTH_CLIENT_SECRET?.trim();
      return id && secret ? { clientId: id, clientSecret: secret } : null;
    },
    http: makeYoutubeHttp(),
    now: () => new Date(),
  };
}
