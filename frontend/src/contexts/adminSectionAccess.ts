/**
 * How the admin shell decides what you may see when it CANNOT find out.
 *
 * ## The bug this exists to kill
 *
 * `/api/admin/me` returns the sections this login may open. Until now the
 * provider collapsed three different outcomes into two states:
 *
 *   - still asking            -> meLoaded false, sections []
 *   - answered "you get X"    -> meLoaded true,  sections [X]
 *   - FAILED, or answered 500 -> meLoaded true,  sections []     <- the bug
 *
 * The third row is indistinguishable from "answered, and you get nothing", and
 * `canSection` was `!meLoaded || sections.includes(section)`. So any network
 * blip or any non-2xx from /me told the whole shell that this admin may see
 * nothing at all. Two things fell out of that, and both were reproduced against
 * the live bundle on 2026-12-03:
 *
 *   1. The sidebar rendered ZERO links. No message, no retry. The only controls
 *      left were Change password and Logout.
 *   2. Worse, ProtectedRoute reads the same `canSection`. With everything
 *      denied, `firstAccessiblePath` falls through its whole preference list to
 *      UNIVERSAL_ADMIN_PATHS[0], so every admin route redirected to
 *      /admin/change-password. The operator was ejected from the page they were
 *      on and parked on a password form with an empty menu.
 *
 * ## The rule
 *
 * Gate strictly ONLY when the server actually answered. "I could not find out"
 * is not "you may see nothing":
 *
 *   loading  -> permissive (unchanged; avoids a nav flash for legacy admins)
 *   resolved -> strict, by the sections the server returned (unchanged)
 *   failed   -> permissive, and SAY SO in the UI
 *
 * Permissive-on-failure is safe because this layer was never the security
 * boundary. The backend's `requireSection` is, it is untouched by this file,
 * and both AdminLayout and ProtectedRoute already say so in their own comments
 * ("This is a UX boundary, not a security one"). The worst case is that a link
 * is offered and the API refuses it, which is visible and recoverable. The old
 * behaviour's worst case was an operator locked out of their own console by a
 * transient 502, which is neither.
 *
 * A successful answer is cached, so the common failure (a reload during a
 * backend blip) restores the real menu rather than the permissive one. The
 * cache holds section NAMES, never the token, and is cleared on login and
 * logout so a second admin on the same browser never inherits the first's menu.
 */

export type MeStatus = 'loading' | 'resolved' | 'failed';

/** Why the shell is showing a menu it could not confirm. `null` = it could. */
export type MeFallback = null | 'permissive' | 'cached';

export interface MeSnapshot {
  sections: string[];
  mgmtRole: string | null;
  adminRole: string | null;
  hasPortalAccount: boolean;
}

export const ME_CACHE_KEY = 'admin.me.v1';

export const EMPTY_SNAPSHOT: MeSnapshot = {
  sections: [],
  mgmtRole: null,
  adminRole: null,
  hasPortalAccount: false,
};

/**
 * Backoff between attempts at /me. Capped on purpose: CLAUDE.md forbids an
 * unbounded retry loop, and a console that silently hammers a failing backend
 * is its own outage. Three attempts total (initial + these two).
 */
export const ME_RETRY_DELAYS_MS: readonly number[] = [800, 2400];

export function shouldRetry(attempt: number): boolean {
  return attempt >= 0 && attempt < ME_RETRY_DELAYS_MS.length;
}

/** Marker the provider throws on a non-2xx, so the status survives to the classifier. */
export const ME_HTTP_PREFIX = 'me_http_';

/**
 * A stable `error_class` for the log line, per CLAUDE.md's observability rules
 * (a bare `Error` is not an acceptable classification).
 */
export function meErrorClass(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message.startsWith(ME_HTTP_PREFIX)) {
    const code = Number(message.slice(ME_HTTP_PREFIX.length));
    if (code === 401 || code === 403) return 'AuthError';
    if (code === 429) return 'RateLimitError';
    if (code >= 500) return 'UpstreamUnavailable';
    return 'ContractViolation';
  }
  return 'NetworkError';
}

/**
 * Retrying a refusal is pointless: a 401/403 will refuse again, and a 4xx that
 * is not rate limiting means we asked wrongly, not that the server flinched.
 *
 * A dead token needs no handling here. Any admin API call made with it hits the
 * axios interceptor in utils/api.ts, which clears the token and routes to
 * /admin/login. Adding a second logout path in this file would mean two
 * mechanisms racing to end the same session.
 */
export function retryableErrorClass(errorClass: string): boolean {
  return errorClass === 'NetworkError'
    || errorClass === 'UpstreamUnavailable'
    || errorClass === 'RateLimitError';
}

export function retryDelayMs(attempt: number): number {
  return ME_RETRY_DELAYS_MS[attempt] ?? 0;
}

/**
 * The gate. Strict only when the server actually answered.
 *
 * Note the shape: `status !== 'resolved'` covers BOTH 'loading' and 'failed'
 * with one rule, which is the whole point. Writing it as two branches invites
 * someone to "tidy" one of them back into a deny.
 */
export function canSectionFor(
  status: MeStatus,
  sections: string[],
  section: string,
): boolean {
  if (status !== 'resolved') return true;
  return sections.includes(section);
}

/** What the UI should admit to, given how the menu was arrived at. */
export function fallbackFor(status: MeStatus, fromCache: boolean): MeFallback {
  if (status === 'failed') return 'permissive';
  if (status === 'resolved' && fromCache) return 'cached';
  return null;
}

/**
 * Normalise whatever /me returned. Defensive because this is a trust boundary:
 * a malformed payload must not become `sections: undefined` and blow up
 * `.includes` deep inside the nav filter.
 */
export function parseMeResponse(d: unknown): MeSnapshot {
  if (typeof d !== 'object' || d === null) return EMPTY_SNAPSHOT;
  const o = d as Record<string, unknown>;
  const user = (typeof o.user === 'object' && o.user !== null)
    ? (o.user as Record<string, unknown>)
    : {};
  return {
    sections: Array.isArray(o.sections)
      ? o.sections.filter((s): s is string => typeof s === 'string')
      : [],
    mgmtRole: typeof o.mgmt_role === 'string' ? o.mgmt_role : null,
    adminRole: typeof user.role === 'string' ? user.role : null,
    hasPortalAccount: o.has_portal_account === true,
  };
}

/**
 * A /me answer is only worth caching if it actually granted something. Caching
 * an empty grant would let a genuine deny-all answer masquerade as a usable
 * fallback later, which is the original bug wearing a different hat.
 */
export function isCacheable(snap: MeSnapshot): boolean {
  return snap.sections.length > 0;
}

export function serializeMe(snap: MeSnapshot): string {
  return JSON.stringify(snap);
}

/** Returns null for anything we cannot fully trust, so the caller falls back. */
export function readCachedMe(raw: string | null): MeSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  if (!Array.isArray(o.sections)) return null;
  const sections = o.sections.filter((s): s is string => typeof s === 'string');
  if (sections.length === 0) return null;
  return {
    sections,
    mgmtRole: typeof o.mgmtRole === 'string' ? o.mgmtRole : null,
    adminRole: typeof o.adminRole === 'string' ? o.adminRole : null,
    hasPortalAccount: o.hasPortalAccount === true,
  };
}

/** The one-line admission shown in the sidebar. Never silently degrade. */
export function fallbackNotice(fallback: MeFallback): string | null {
  if (fallback === 'permissive') {
    return 'Could not confirm your permissions, so the full menu is showing. The server still decides what opens.';
  }
  if (fallback === 'cached') {
    return 'Could not reach the server, so this is your last confirmed menu.';
  }
  return null;
}
