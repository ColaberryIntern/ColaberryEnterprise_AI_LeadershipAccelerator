/**
 * Zendesk OAuth sign-in for the read-only adapter (AO10.3b). Zendesk stopped issuing API tokens for this account (they
 * are removed for everyone on 2027-04-30), so the workspace signs in as an OAuth client with the READ scope: Zendesk
 * itself refuses any write, on top of zendeskClient.ts sending only GET.
 *
 *   ZENDESK_CLIENT_ID       the OAuth client's identifier (Admin Center > APIs > OAuth clients)
 *   ZENDESK_CLIENT_SECRET   its secret
 *   ZENDESK_REFRESH_TOKEN   the refresh token from the one-time approval; SEED ONLY (see below)
 *
 * Zendesk issues a 30-minute access token and a 30-day refresh token that is REPLACED on every renewal. So:
 *   - the access token lives in memory and is renewed a minute before it expires, one renewal at a time (single
 *     flight), because two concurrent renewals would each spend the same refresh token and one would lose;
 *   - every new refresh token is written to oauth_token_vault (provider 'zendesk', the table graphTokenStore uses)
 *     BEFORE the new access token is used, so a restart resumes from the newest one. The env var only seeds the vault.
 *
 * Failure modes, all as SourceError so Setup and Support name them:
 *   no refresh token anywhere, or Zendesk rejects it (400/401: revoked, expired after 30 idle days, or superseded)
 *     -> AuthError; recovery is one re-approval and a new ZENDESK_REFRESH_TOKEN (backend/.env.example);
 *   429/5xx/network -> UpstreamUnavailable, timeout -> TimeoutError (the guard retries those, capped);
 *   a 2xx without an access token -> ContractViolation.
 *   A failed vault WRITE is logged and does not fail the read: the new token still works in memory, and the log line
 *   (admissions_ops_zendesk_vault_write_failed) is the signal that a restart would need a re-approval.
 * Not handled: more than one backend process sharing the vault (production runs one).
 * Tokens and the secret are never logged, never put in a URL.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { SourceError } from './sourceTypes';

export interface ZendeskOAuth {
  /** A valid access token, renewing it when it is missing or about to expire. */
  accessToken(fetchImpl?: typeof fetch): Promise<string>;
  /** Forget the in-memory access token (after a 401), so the next call renews. */
  invalidate(): void;
}

export interface RefreshTokenStore {
  load(): Promise<string | undefined>;
  save(token: string): Promise<void>;
}

const PROVIDER = 'zendesk';
const MARGIN_MS = 60_000;
const DEFAULT_LIFETIME_S = 1800;

const log = (level: 'warn' | 'error', event: string, error_class: string, context: Record<string, unknown> = {}) =>
  console[level](JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: 'failure', error_class, context }));

/** The vault first (the newest rotated token), the env seed second. Never throws: a read failure falls back to the seed. */
export function vaultStore(seed: string | undefined = process.env.ZENDESK_REFRESH_TOKEN?.trim() || undefined): RefreshTokenStore {
  return {
    async load() {
      try {
        const rows = await sequelize.query<{ refresh_token: string }>('SELECT refresh_token FROM oauth_token_vault WHERE provider = :provider LIMIT 1',
          { replacements: { provider: PROVIDER }, type: QueryTypes.SELECT });
        if (rows[0]?.refresh_token) return rows[0].refresh_token;
      } catch (err) {
        log('warn', 'admissions_ops_zendesk_vault_read_failed', 'UpstreamUnavailable', { message: String((err as Error)?.message).slice(0, 200) });
      }
      return seed;
    },
    async save(token) {
      await sequelize.query(
        `INSERT INTO oauth_token_vault (provider, refresh_token, rotated_at, updated_at) VALUES (:provider, :token, NOW(), NOW())
         ON CONFLICT (provider) DO UPDATE SET refresh_token = EXCLUDED.refresh_token, rotated_at = NOW(), updated_at = NOW()`,
        { replacements: { provider: PROVIDER, token } });
    },
  };
}

interface TokenResponse { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown }

export function makeZendeskOAuth(subdomain: string, clientId: string, clientSecret: string, store: RefreshTokenStore, now: () => number = Date.now): ZendeskOAuth {
  let cached: { token: string; expiresAt: number } | null = null;
  let inFlight: Promise<string> | null = null;

  async function renew(fetchImpl: typeof fetch): Promise<string> {
    const refresh = await store.load();
    if (!refresh) throw new SourceError('AuthError', 'Zendesk has no refresh token: approve the connection once', 'zendesk');
    let res: Response;
    try {
      res = await fetchImpl(`https://${subdomain}.zendesk.com/oauth/tokens`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, client_secret: clientSecret, scope: 'read' }),
      });
    } catch (err) {
      const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
      throw new SourceError(timedOut ? 'TimeoutError' : 'UpstreamUnavailable', 'Zendesk token renewal failed', 'zendesk');
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new SourceError('AuthError', `Zendesk refused the refresh token (${res.status}): approve the connection again`, 'zendesk');
    if (res.status === 429 || res.status >= 500) throw new SourceError('UpstreamUnavailable', `Zendesk token renewal answered ${res.status}`, 'zendesk');
    if (!res.ok) throw new SourceError('ContractViolation', `Zendesk token renewal answered ${res.status}`, 'zendesk');
    let body: TokenResponse;
    try { body = (await res.json()) as TokenResponse; } catch { throw new SourceError('ContractViolation', 'Zendesk token renewal returned a body that is not JSON', 'zendesk'); }
    if (typeof body.access_token !== 'string' || !body.access_token) throw new SourceError('ContractViolation', 'Zendesk token renewal returned no access token', 'zendesk');
    if (typeof body.refresh_token === 'string' && body.refresh_token && body.refresh_token !== refresh) {
      try { await store.save(body.refresh_token); } catch (err) {
        log('error', 'admissions_ops_zendesk_vault_write_failed', 'UpstreamUnavailable', { message: String((err as Error)?.message).slice(0, 200), token_length: body.refresh_token.length });
      }
    }
    const lifetime = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : DEFAULT_LIFETIME_S;
    cached = { token: body.access_token, expiresAt: now() + lifetime * 1000 - MARGIN_MS };
    return cached.token;
  }

  return {
    async accessToken(fetchImpl: typeof fetch = fetch) {
      if (cached && now() < cached.expiresAt) return cached.token;
      if (!inFlight) inFlight = renew(fetchImpl).finally(() => { inFlight = null; });
      return inFlight;
    },
    invalidate() { cached = null; },
  };
}
