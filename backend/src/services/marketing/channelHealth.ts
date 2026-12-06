/**
 * channelHealth - deciding whether a connected account is actually still usable, with no
 * database and no network standing by.
 *
 * Pure by construction, in the same spirit as overviewHealth: no I/O, no model imports, no
 * clock of its own. channelHealthService does the talking; this file does the judging, so the
 * judgements can be tested without mocking a provider.
 *
 * WHY THIS EXISTS AT ALL. overviewHealth already reads an expired access token correctly and
 * the Overview banner already says "LinkedIn is not working" - that part was never broken. What
 * was missing is that NOTHING EVER WROTE marketing_channel_accounts.last_health_check_at. The
 * only code that touched those three columns was channelAccountService.getAccessToken, and only
 * on the narrow case of a credential that will not DECRYPT. A credential that opens perfectly
 * and is simply dead at the provider sailed straight through, so a channel could be unusable for
 * weeks with no record that anyone had ever checked. Ali's LinkedIn expired 2026-11-15 and all
 * three columns were still NULL on 2026-12-05, twenty days later.
 *
 * THE FAILURE MODES THIS FILE HANDLES, and the ones it does not (CLAUDE.md Failure-First):
 *   handled      - an access token past token_expires_at; a provider answering 401/403;
 *                  a provider rate-limiting us; a provider 5xx; a request that times out;
 *                  an account with no access token at all.
 *   NOT handled  - a token the provider silently downgraded (scopes revoked server-side while
 *                  the token still authenticates). Detecting that needs a per-provider write
 *                  probe, which this scan deliberately does not do: a health check must never
 *                  have side effects on the brand's public feed.
 */

/** How an account came out of a check. `errorClass` is null only when ok. */
export interface HealthVerdict {
  ok: boolean;
  errorClass: string | null;
  /** Plain-language reason, safe to show an operator. Never contains a token or a URL. */
  detail: string;
}

export interface CredentialLike {
  credential_type: string;
  token_expires_at: Date | string | null;
}

export interface AccountLike {
  id: string;
  provider: string;
  status: string;
  revoked_at: Date | string | null;
  credentials: CredentialLike[];
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Accounts a scan should leave alone.
 *
 * `revoked` was a deliberate human act and re-checking it every six hours would overwrite the
 * record of that act with noise. `needs_selection` holds a live token that nobody has chosen a
 * destination for; its problem is a missing decision, not a dead credential, and marking it
 * unhealthy would send the operator to reconnect something that works.
 */
export function isScannable(account: AccountLike): boolean {
  if (account.status === 'revoked' || asDate(account.revoked_at)) return false;
  if (account.status === 'needs_selection') return false;
  return true;
}

/**
 * The verdict reachable without touching the network.
 *
 * Returns null when the stored state proves nothing either way, which means the caller should
 * ask the provider. An expiry already past is conclusive on its own: no provider call can
 * rescue it, and spending a request to be told 401 is waste.
 */
export function expiryVerdict(account: AccountLike, now: Date): HealthVerdict | null {
  const access = account.credentials.find((c) => c.credential_type === 'access_token');
  if (!access) {
    return {
      ok: false,
      errorClass: 'CredentialMissing',
      detail: 'No access token is stored for this account. It has to be reconnected.',
    };
  }
  const expiry = asDate(access.token_expires_at);
  if (expiry && expiry.getTime() <= now.getTime()) {
    return {
      ok: false,
      errorClass: 'TokenExpired',
      detail: 'The stored access token expired, so posts to this account will be refused.',
    };
  }
  return null;
}

/**
 * What a provider's HTTP status means for the account.
 *
 * The distinction that matters is between "this account is broken" and "the provider is having
 * a bad minute". Getting it wrong in the generous direction leaves a dead channel reading
 * healthy; getting it wrong in the harsh direction marks every account on a network dead the
 * moment that network has an outage, and sends the operator to reconnect things that are fine.
 */
export function classifyStatus(status: number): HealthVerdict {
  if (status >= 200 && status < 300) {
    return { ok: true, errorClass: null, detail: 'The provider accepted the token.' };
  }
  if (status === 401) {
    return { ok: false, errorClass: 'AuthError', detail: 'The provider rejected the token. It has to be reconnected.' };
  }
  if (status === 403) {
    return { ok: false, errorClass: 'ScopeDenied', detail: 'The token is valid but no longer carries the permissions we need.' };
  }
  if (status === 429) {
    return { ok: false, errorClass: 'RateLimitError', detail: 'The provider rate-limited the check. The account itself may be fine.' };
  }
  if (status >= 500) {
    return { ok: false, errorClass: 'UpstreamUnavailable', detail: 'The provider could not answer. The account itself may be fine.' };
  }
  return { ok: false, errorClass: 'UnexpectedStatus', detail: `The provider answered unexpectedly (HTTP ${status}).` };
}

/**
 * Error classes that say the ACCOUNT is broken, as opposed to the provider being unreachable.
 *
 * Only these may change an account's status. A rate limit or a 503 is recorded in the health
 * columns so the next reader knows the check did not get a clean answer, but it must never
 * promote itself into "go and reconnect this".
 */
const ACCOUNT_FAULT_CLASSES = new Set(['TokenExpired', 'AuthError', 'ScopeDenied', 'CredentialMissing']);

export function isAccountFault(errorClass: string | null): boolean {
  return errorClass !== null && ACCOUNT_FAULT_CLASSES.has(errorClass);
}

/**
 * The status an account should carry after a check, or null to leave it exactly as it is.
 *
 * Returning null rather than the current value is deliberate: the caller writes a status only
 * when this says to, so a scan that changes nothing issues no status write at all and cannot
 * race a reconnect that landed a second earlier.
 */
export function nextStatus(currentStatus: string, verdict: HealthVerdict): string | null {
  if (verdict.ok) {
    // A passing check clears a previous failure, but only from the state that failure set.
    // Anything else (revoked, needs_selection, disabled) was set by a person or another rule.
    return currentStatus === 'needs_reconnect' ? 'connected' : null;
  }
  if (!isAccountFault(verdict.errorClass)) return null;
  return currentStatus === 'connected' ? 'needs_reconnect' : null;
}
