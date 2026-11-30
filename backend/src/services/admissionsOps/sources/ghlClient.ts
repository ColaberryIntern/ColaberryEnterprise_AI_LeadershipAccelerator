/**
 * The workspace's GHL client: GET only, one sub-account (AO3.2; account fixed in AO10.1).
 *
 * WHICH ACCOUNT. GHL v1 keys are per sub-account. Admissions lives in "Colaberry School of Data Analytics"
 * (setting ghl_api_key_school_of_data_analytics: 16,981 contacts and the Admissions Pipeline, checked read-only on
 * 2026-11-30). The historical ghl_api_key belongs to "Agent Cory AI" (2 opportunities in all), which this workspace read
 * until AO10.1. There is deliberately NO fallback to that key: reading the wrong CRM would show the wrong person's
 * status as if it were right (the same rule as services/leads/ghlAccountRouting.ts). No key means Not connected.
 *
 * Failures are classified (401/403 AuthError, 429/5xx UpstreamUnavailable, a 2xx that is not JSON ContractViolation),
 * with a 10 s timeout on every request. Two contracts, so nothing opts into "not found" by accident:
 *   ghlGet     any 404 is an OUTAGE (UpstreamUnavailable): a list or search endpoint that answers 404 has moved or
 *              gone (GHL v1 is deprecated), and treating it as "nobody" would hide it and keep health "ok";
 *   ghlGetOne  for a single-contact read only: 404 means that contact is gone or merged, so it returns null.
 */
import { getSetting } from '../../settingsService';
import { SourceError } from './sourceTypes';

export const GHL_KEY_SETTING = 'ghl_api_key_school_of_data_analytics';
const GHL_BASE = 'https://rest.gohighlevel.com/v1';

export function ghlGet<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  return request<T>(path, fetchImpl, false) as Promise<T>;
}
export function ghlGetOne<T>(path: string, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  return request<T>(path, fetchImpl, true);
}

async function request<T>(path: string, fetchImpl: typeof fetch, notFoundIsNull: boolean): Promise<T | null> {
  const raw = await getSetting(GHL_KEY_SETTING);
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) throw new SourceError('NotConnected', `GHL key ${GHL_KEY_SETTING} is not set`, 'ghl');
  let res: Response;
  try {
    res = await fetchImpl(`${GHL_BASE}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    const timedOut = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError';
    throw new SourceError(timedOut ? 'TimeoutError' : 'UpstreamUnavailable', `GHL GET ${path.split('?')[0]} failed`, 'ghl');
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('AuthError', `GHL refused the key (${res.status})`, 'ghl');
  if (res.status === 429 || res.status >= 500) throw new SourceError('UpstreamUnavailable', `GHL answered ${res.status}`, 'ghl');
  if (res.status === 404) {
    if (notFoundIsNull) return null;
    throw new SourceError('UpstreamUnavailable', `GHL ${path.split('?')[0]} answered 404 (endpoint missing)`, 'ghl');
  }
  if (!res.ok) throw new SourceError('ContractViolation', `GHL answered ${res.status}`, 'ghl');
  try { return (await res.json()) as T; } catch { throw new SourceError('ContractViolation', 'GHL returned a body that is not JSON', 'ghl'); }
}
