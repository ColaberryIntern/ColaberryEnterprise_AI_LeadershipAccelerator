/**
 * The workspace's Zendesk client (AO10.3, M4 D2): GET only, one account, configured from the environment.
 *
 *   ZENDESK_SUBDOMAIN   the account, e.g. "colaberry" for colaberry.zendesk.com (a trailing ".zendesk.com" is accepted)
 * then ONE of two sign-ins:
 *   OAuth (AO10.3b, preferred; Zendesk removes API tokens on 2027-04-30):
 *     ZENDESK_CLIENT_ID + ZENDESK_CLIENT_SECRET (+ ZENDESK_REFRESH_TOKEN to seed), read scope. See zendeskOAuth.ts.
 *   API token (the original AO10.3 path, still accepted):
 *     ZENDESK_EMAIL + ZENDESK_API_TOKEN (Admin Center > Apps and integrations > Zendesk API)
 * OAuth wins when both are set. Anything missing or malformed means NOT CONNECTED: the registry keeps the fixture and
 * every screen says so. Credentials are sent only in the Authorization header, never in a URL, and never logged.
 *
 * Failures are classified like GHL (ghlClient.ts): 401/403 AuthError, 429/5xx UpstreamUnavailable, a 2xx that is not
 * JSON ContractViolation, a 10 s timeout on every request. Under OAuth a 401 also drops the in-memory access token so
 * the next read renews it. Two contracts so nothing opts into "not found" by accident:
 *   zendeskGet     any 404 is an OUTAGE (the endpoint moved or the account is wrong), never "nobody";
 *   zendeskGetOne  a single-record read: 404 means that user is gone, so it returns null.
 */
import { SourceError } from './sourceTypes';
import { makeZendeskOAuth, vaultStore, type ZendeskOAuth } from './zendeskOAuth';

export type ZendeskConfig =
  | { subdomain: string; email: string; token: string; oauth?: undefined }
  | { subdomain: string; oauth: ZendeskOAuth };

type OAuthFactory = (subdomain: string, clientId: string, clientSecret: string, seed: string | undefined) => ZendeskOAuth;
const defaultOAuth: OAuthFactory = (sub, id, secret, seed) => makeZendeskOAuth(sub, id, secret, vaultStore(seed));

export function zendeskConfig(env: NodeJS.ProcessEnv = process.env, oauthFor: OAuthFactory = defaultOAuth): ZendeskConfig | null {
  const subdomain = (env.ZENDESK_SUBDOMAIN ?? '').trim().toLowerCase().replace(/\.zendesk\.com$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain)) return null;
  const clientId = (env.ZENDESK_CLIENT_ID ?? '').trim();
  const clientSecret = (env.ZENDESK_CLIENT_SECRET ?? '').trim();
  if (clientId && clientSecret) return { subdomain, oauth: oauthFor(subdomain, clientId, clientSecret, env.ZENDESK_REFRESH_TOKEN?.trim() || undefined) };
  const email = (env.ZENDESK_EMAIL ?? '').trim();
  const token = (env.ZENDESK_API_TOKEN ?? '').trim();
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !token) return null;
  return { subdomain, email, token };
}

/** The agent-facing link to one ticket (for a person to open; the API is never linked). */
export const ticketUrl = (cfg: ZendeskConfig, id: number) => `https://${cfg.subdomain}.zendesk.com/agent/tickets/${id}`;

export function zendeskGet<T>(cfg: ZendeskConfig, path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  return request<T>(cfg, path, fetchImpl, false) as Promise<T>;
}
export function zendeskGetOne<T>(cfg: ZendeskConfig, path: string, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  return request<T>(cfg, path, fetchImpl, true);
}

async function authorization(cfg: ZendeskConfig, fetchImpl: typeof fetch): Promise<string> {
  if (cfg.oauth) return `Bearer ${await cfg.oauth.accessToken(fetchImpl)}`;
  return `Basic ${Buffer.from(`${cfg.email}/token:${cfg.token}`).toString('base64')}`;
}

async function request<T>(cfg: ZendeskConfig, path: string, fetchImpl: typeof fetch, notFoundIsNull: boolean): Promise<T | null> {
  const where = path.split('?')[0];
  const auth = await authorization(cfg, fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl(`https://${cfg.subdomain}.zendesk.com${path}`, { method: 'GET', headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
    throw new SourceError(timedOut ? 'TimeoutError' : 'UpstreamUnavailable', `Zendesk GET ${where} failed`, 'zendesk');
  }
  if (res.status === 401 || res.status === 403) {
    if (res.status === 401) cfg.oauth?.invalidate();
    throw new SourceError('AuthError', `Zendesk refused the credentials (${res.status})`, 'zendesk');
  }
  if (res.status === 429 || res.status >= 500) throw new SourceError('UpstreamUnavailable', `Zendesk answered ${res.status}`, 'zendesk');
  if (res.status === 404) {
    if (notFoundIsNull) return null;
    throw new SourceError('UpstreamUnavailable', `Zendesk ${where} answered 404 (endpoint missing)`, 'zendesk');
  }
  if (!res.ok) throw new SourceError('ContractViolation', `Zendesk answered ${res.status}`, 'zendesk');
  try { return (await res.json()) as T; } catch { throw new SourceError('ContractViolation', 'Zendesk returned a body that is not JSON', 'zendesk'); }
}
