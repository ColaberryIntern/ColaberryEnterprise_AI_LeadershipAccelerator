/**
 * The workspace's GHL client: GET only, one sub-account (AO3.2; account fixed in AO10.1).
 *
 * WHICH ACCOUNT. A GHL credential is per sub-account. Admissions lives in "Colaberry School of
 * Data Analytics" (16,981 contacts and the Admissions Pipeline, checked read-only on
 * 2026-11-30). The historical default credential belongs to "Agent Cory AI" (2 opportunities in
 * all), which this workspace read until AO10.1. There is deliberately NO fallback to that
 * account: reading the wrong CRM would show the wrong person's status as if it were right (the
 * same rule as services/leads/ghlAccountRouting.ts). No credential means Not connected.
 *
 * API v2. v1 was retired and stopped answering on 2026-12-06. Three things changed here:
 *   - the host, and the now-mandatory `Version` header, both owned by `ghl/ghlV2Transport.ts`;
 *   - the credential, which is a Private Integration Token PLUS a location, because a PIT is
 *     not a JWT and names no sub-account;
 *   - `locationId` is a required query parameter on v2's list and search endpoints, so a caller
 *     that needs it passes a path-BUILDER rather than a path, and receives the location this
 *     request is actually authenticated for. That keeps one credential resolution per request
 *     and makes it impossible to build a query naming one location and send it with another's
 *     token.
 *
 * Failures are classified (401/403 AuthError, 429/5xx UpstreamUnavailable, a 2xx that is not
 * JSON ContractViolation), with a timeout on every request. Two contracts, so nothing opts into
 * "not found" by accident:
 *   ghlGet     any 404 is an OUTAGE (UpstreamUnavailable): a list or search endpoint that
 *              answers 404 has moved or gone, and treating it as "nobody" would hide it and
 *              keep health "ok";
 *   ghlGetOne  for a single-contact read only: 404 means that contact is gone or merged, so it
 *              returns null.
 */
import { resolveGhlCredential } from '../../ghl/ghlCredentials';
import { ghlV2Fetch } from '../../ghl/ghlV2Transport';
import { v2TokenSettingFor } from '../../ghl/ghlCredentials';
import { SourceError } from './sourceTypes';

/** Admissions reads exactly this sub-account. */
export const GHL_ACCOUNT = 'school_of_data_analytics';

/** Named for the error messages and for the admin settings page. */
export const GHL_KEY_SETTING = v2TokenSettingFor(GHL_ACCOUNT);

/** A path, or a builder given the location this request is authenticated for. */
export type GhlPath = string | ((locationId: string) => string);

export function ghlGet<T>(path: GhlPath, fetchImpl: typeof fetch = fetch): Promise<T> {
  return request<T>(path, fetchImpl, false) as Promise<T>;
}
export function ghlGetOne<T>(path: GhlPath, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  return request<T>(path, fetchImpl, true);
}

async function request<T>(
  path: GhlPath,
  fetchImpl: typeof fetch,
  notFoundIsNull: boolean
): Promise<T | null> {
  const outcome = await resolveGhlCredential(GHL_ACCOUNT);
  if (outcome.status !== 'ready') {
    // Half provisioned is not connected. A token with no location cannot address this
    // sub-account's lists at all, so saying "connected" would promise a read we cannot do.
    throw new SourceError(
      'NotConnected',
      outcome.status === 'no_token'
        ? `GHL token ${outcome.settingKey} is not set`
        : `GHL location ${outcome.settingKey} is not set`,
      'ghl'
    );
  }
  const credential = outcome.credential;
  const resolved = typeof path === 'function' ? path(credential.locationId) : path;

  const result = await ghlV2Fetch<T>(resolved, 'GET', credential, undefined, fetchImpl);

  if (result.success) {
    if (result.data === undefined) {
      throw new SourceError('ContractViolation', 'GHL returned a body that is not JSON', 'ghl');
    }
    return result.data;
  }

  const status = result.status;
  const where = resolved.split('?')[0];
  if (status === undefined) {
    // No status means the request never completed: a timeout or a transport failure.
    const timedOut = /timeout|abort/i.test(result.error ?? '');
    throw new SourceError(
      timedOut ? 'TimeoutError' : 'UpstreamUnavailable',
      `GHL GET ${where} failed`,
      'ghl'
    );
  }
  if (status === 401 || status === 403) {
    throw new SourceError('AuthError', `GHL refused the credential (${status})`, 'ghl');
  }
  if (status === 429 || status >= 500) {
    throw new SourceError('UpstreamUnavailable', `GHL answered ${status}`, 'ghl');
  }
  if (status === 404) {
    if (notFoundIsNull) return null;
    throw new SourceError('UpstreamUnavailable', `GHL ${where} answered 404 (endpoint missing)`, 'ghl');
  }
  throw new SourceError('ContractViolation', `GHL answered ${status}`, 'ghl');
}
