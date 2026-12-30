import { ProviderPublishError } from '../publishing/socialProviderAdapter';

/**
 * refreshingToken - an access token that is valid NOW for networks whose access tokens are short
 * and whose refresh tokens ROTATE (X: 2 hours, rotated on every renewal; TikTok: 24 hours,
 * possibly replaced on renewal). The network-specific part - the one HTTP call - is `renew`,
 * supplied by marketing/xToken and marketing/tiktokToken.
 *
 * Same contract as youtubeToken (which predates this and keeps its own copy; Google does not
 * rotate refresh tokens, so it never needed the rotation step):
 *   - stored token good for more than REFRESH_MARGIN_MS -> returned, no network call;
 *   - otherwise renewed, saved, returned. One renewal per account in flight per process.
 *
 * ROTATION ORDER MATTERS. A rotating network invalidates the old refresh token the moment it
 * issues a new one. The new refresh token is therefore written FIRST, then the access token: if
 * the second write fails, the next call renews again with a refresh token that still works. The
 * reverse order would strand the account on a dead refresh token.
 *
 * FAILURE MODES:
 *   - `renew` throws ProviderPublishError code `auth_failed` (revoked / expired grant): the
 *     account is marked needs_reconnect and the error propagates PERMANENT.
 *   - other ProviderPublishErrors propagate with their own retryability (5xx/429 transient).
 *   - a failed write after a successful renewal propagates (transient); see rotation order.
 * Not handled: two processes renewing one rotating account at the same moment. The loser's
 * refresh token is already spent and it gets `auth_failed`; the account then needs a reconnect.
 * The worker runs one process today, which is what makes that acceptable.
 *
 * Tokens are never logged: log lines carry the account id, expiry, status and error class.
 */

export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export interface RenewedTokens {
  accessToken: string;
  expiresAt: Date | null;
  /** The replacement refresh token, when the network issued one. */
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
}

export interface RefreshingTokenDeps {
  /** Service name in log lines, e.g. `marketing-x-token`. */
  service: string;
  readAccess: (accountId: string) => Promise<{ token: string; expiresAt: Date | null }>;
  readRefresh: (accountId: string) => Promise<string>;
  saveAccess: (accountId: string, token: string, expiresAt: Date | null) => Promise<void>;
  saveRefresh: (accountId: string, token: string, expiresAt: Date | null) => Promise<void>;
  markNeedsReconnect: (accountId: string, errorClass: string) => Promise<void>;
  /** The one network call. Throws ProviderPublishError; code `auth_failed` means the grant is gone. */
  renew: (refreshToken: string) => Promise<RenewedTokens>;
  now: () => Date;
}

function log(service: string, level: 'info' | 'error', event: string, outcome: 'success' | 'failure', context: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service, event, outcome, context });
  if (level === 'error') console.error(line); else console.log(line);
}

export function needsRefresh(expiresAt: Date | null, now: Date): boolean {
  return expiresAt === null || expiresAt.getTime() - now.getTime() <= REFRESH_MARGIN_MS;
}

/** Seconds-from-now as the token endpoints send it, to an absolute expiry. */
export function expiryAfter(now: Date, seconds: unknown): Date | null {
  const n = typeof seconds === 'number' ? seconds : Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(now.getTime() + n * 1000) : null;
}

async function refresh(accountId: string, deps: RefreshingTokenDeps): Promise<string> {
  const started = Date.now();
  const refreshToken = await deps.readRefresh(accountId);
  let renewed: RenewedTokens;
  try {
    renewed = await deps.renew(refreshToken);
  } catch (err) {
    const code = err instanceof ProviderPublishError ? err.providerCode : null;
    log(deps.service, 'error', 'token_refresh_failed', 'failure', {
      account_id: accountId, error_class: code ?? (err as Error)?.name ?? 'Error',
      http_status: err instanceof ProviderPublishError ? err.httpStatus : null, duration_ms: Date.now() - started,
    });
    if (code === 'auth_failed') await deps.markNeedsReconnect(accountId, 'AuthError');
    throw err;
  }
  const rotated = renewed.refreshToken !== null && renewed.refreshToken !== refreshToken;
  if (rotated) await deps.saveRefresh(accountId, renewed.refreshToken!, renewed.refreshExpiresAt);
  await deps.saveAccess(accountId, renewed.accessToken, renewed.expiresAt);
  log(deps.service, 'info', 'token_refreshed', 'success', {
    account_id: accountId, expires_at: renewed.expiresAt?.toISOString() ?? null, refresh_rotated: rotated, duration_ms: Date.now() - started,
  });
  return renewed.accessToken;
}

/** Build a getter. One in-flight renewal per account per getter. */
export function makeRefreshingTokenGetter(deps: RefreshingTokenDeps): (accountId: string) => Promise<string> {
  const inFlight = new Map<string, Promise<string>>();
  return async (accountId) => {
    const pending = inFlight.get(accountId);
    if (pending) return pending;
    const current = await deps.readAccess(accountId);
    if (!needsRefresh(current.expiresAt, deps.now())) return current.token;
    // Re-check after the await: a concurrent caller may have started the renewal meanwhile, and a
    // second renewal of a ROTATING refresh token would spend the token the first one just got.
    const raced = inFlight.get(accountId);
    if (raced) return raced;
    const p = refresh(accountId, deps).finally(() => inFlight.delete(accountId));
    inFlight.set(accountId, p);
    return p;
  };
}

/** The vault-backed half of the deps: everything but `service` and `renew`. Models load on first use. */
export function vaultTokenStore(): Omit<RefreshingTokenDeps, 'service' | 'renew'> {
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
    saveRefresh: async (accountId, token, expiresAt) => {
      await (await import('./channelAccountService')).rotateCredential(accountId, 'refresh_token', token, expiresAt);
    },
    markNeedsReconnect: async (accountId, errorClass) => {
      const { ChannelAccount } = await import('../../models');
      await ChannelAccount.update(
        { status: 'needs_reconnect', last_health_ok: false, last_health_error_class: errorClass, last_health_check_at: new Date() },
        { where: { id: accountId } },
      );
    },
    now: () => new Date(),
  };
}
