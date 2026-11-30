/**
 * The workspace's Zendesk client (AO10.3, M4 D2): GET only, one account, from three environment variables.
 *
 *   ZENDESK_SUBDOMAIN   the account, e.g. "colaberry" for colaberry.zendesk.com (a trailing ".zendesk.com" is accepted)
 *   ZENDESK_EMAIL       the agent the API token belongs to
 *   ZENDESK_API_TOKEN   a read-only token (Admin Center > Apps and integrations > Zendesk API)
 *
 * Any of them missing or malformed means NOT CONNECTED: the registry keeps the fixture and every screen says so. The
 * token is sent only in the Authorization header, never in a URL, and never logged.
 *
 * Failures are classified like GHL (ghlClient.ts): 401/403 AuthError, 429/5xx UpstreamUnavailable, a 2xx that is not
 * JSON ContractViolation, a 10 s timeout on every request. Two contracts so nothing opts into "not found" by accident:
 *   zendeskGet     any 404 is an OUTAGE (the endpoint moved or the account is wrong), never "nobody";
 *   zendeskGetOne  a single-record read: 404 means that user is gone, so it returns null.
 */
import { SourceError } from './sourceTypes';

export interface ZendeskConfig { subdomain: string; email: string; token: string }

export function zendeskConfig(env: NodeJS.ProcessEnv = process.env): ZendeskConfig | null {
  const subdomain = (env.ZENDESK_SUBDOMAIN ?? '').trim().toLowerCase().replace(/\.zendesk\.com$/, '');
  const email = (env.ZENDESK_EMAIL ?? '').trim();
  const token = (env.ZENDESK_API_TOKEN ?? '').trim();
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain) || !/^[^@\s]+@[^@\s]+$/.test(email) || !token) return null;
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

async function request<T>(cfg: ZendeskConfig, path: string, fetchImpl: typeof fetch, notFoundIsNull: boolean): Promise<T | null> {
  const where = path.split('?')[0];
  const auth = Buffer.from(`${cfg.email}/token:${cfg.token}`).toString('base64');
  let res: Response;
  try {
    res = await fetchImpl(`https://${cfg.subdomain}.zendesk.com${path}`, { method: 'GET', headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
    throw new SourceError(timedOut ? 'TimeoutError' : 'UpstreamUnavailable', `Zendesk GET ${where} failed`, 'zendesk');
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('AuthError', `Zendesk refused the token (${res.status})`, 'zendesk');
  if (res.status === 429 || res.status >= 500) throw new SourceError('UpstreamUnavailable', `Zendesk answered ${res.status}`, 'zendesk');
  if (res.status === 404) {
    if (notFoundIsNull) return null;
    throw new SourceError('UpstreamUnavailable', `Zendesk ${where} answered 404 (endpoint missing)`, 'zendesk');
  }
  if (!res.ok) throw new SourceError('ContractViolation', `Zendesk answered ${res.status}`, 'zendesk');
  try { return (await res.json()) as T; } catch { throw new SourceError('ContractViolation', 'Zendesk returned a body that is not JSON', 'zendesk'); }
}
