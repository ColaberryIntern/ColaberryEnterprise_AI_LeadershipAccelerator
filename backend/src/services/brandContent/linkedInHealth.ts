import { centralDateKey } from '../centralDate';

/**
 * The brand's LinkedIn member account, and whether Ali needs to reconnect it (BE1.5, BCE-04). Pure.
 *
 * Correction to the kit, from the repo: the existing warning is 14 days, in the UI only, with no email
 * and no token refresh (overviewHealth.EXPIRY_WARNING_DAYS). This module adds the 7-day email rule
 * for the engine's brand only; the 14-day UI badge elsewhere is unchanged.
 *
 * Days are counted in CENTRAL CALENDAR DAYS: a token expiring at 1 AM Central on the 18th is "7 days"
 * all day on the 11th, whatever the hour the check runs. That is what makes "one email per account
 * per day" and "7 warns, 8 does not" stable across the day.
 */

export const RECONNECT_WARNING_DAYS = 7;

export interface AccountFacts {
  id: string;
  brand_id: string | null;
  provider: string;
  status: string;
  revoked_at: Date | string | null;
  display_name: string | null;
  /** The admin who ran the LinkedIn member sign-in (the account is that person's LinkedIn identity). */
  connected_by?: string | null;
  /** The access token's expiry, from marketing_connector_credentials; null when unknown. */
  access_token_expires_at: Date | string | null;
}

export type Verdict =
  | { kind: 'ok'; daysLeft: number | null }
  | { kind: 'expiring'; daysLeft: number }
  | { kind: 'expired'; daysLeft: number }
  | { kind: 'needs_reconnect'; daysLeft: number | null }
  | { kind: 'no_account' };

const DAY_MS = 86_400_000;

/** Whole Central calendar days from `now` to `at` (negative once past). */
export function centralDaysUntil(at: Date | string, now: Date): number {
  const a = Date.parse(`${centralDateKey(new Date(at).getTime())}T00:00:00Z`);
  const b = Date.parse(`${centralDateKey(now.getTime())}T00:00:00Z`);
  return Math.round((a - b) / DAY_MS);
}

/** Accounts the engine can post as, or could again after a reconnect. disabled and needs_selection are not candidates. */
const LIVE_STATUSES = new Set(['connected', 'needs_reconnect']);
const live = (a: AccountFacts) => a.provider === 'linkedin_member' && LIVE_STATUSES.has(a.status) && !a.revoked_at;

/**
 * The account the engine posts as. The program's own channel_account_id wins when it is a live LinkedIn
 * member account on this brand; otherwise the brand's single live LinkedIn member account (connecting
 * supersedes siblings, so there is at most one). Anything else resolves to null rather than guessing.
 */
export function pickBrandLinkedInAccount(brandId: string, accounts: readonly AccountFacts[], programAccountId: string | null): AccountFacts | null {
  const candidates = accounts.filter((a) => a.brand_id === brandId && live(a));
  if (programAccountId) {
    const bound = candidates.find((a) => a.id === programAccountId);
    if (bound) return bound;
  }
  return candidates.length === 1 ? candidates[0] : null;
}

export function reconnectVerdict(account: AccountFacts | null, now: Date): Verdict {
  if (!account) return { kind: 'no_account' };
  const daysLeft = account.access_token_expires_at ? centralDaysUntil(account.access_token_expires_at, now) : null;
  if (account.status === 'needs_reconnect') return { kind: 'needs_reconnect', daysLeft };
  if (daysLeft === null) return { kind: 'ok', daysLeft: null };
  if (daysLeft < 0 || new Date(account.access_token_expires_at as string | Date).getTime() <= now.getTime()) {
    return { kind: 'expired', daysLeft };
  }
  if (daysLeft <= RECONNECT_WARNING_DAYS) return { kind: 'expiring', daysLeft };
  return { kind: 'ok', daysLeft };
}

/** Does this verdict call for the email? */
export const needsEmail = (v: Verdict): boolean => v.kind === 'expiring' || v.kind === 'expired' || v.kind === 'needs_reconnect';

/** One line for the admin tab and the email subject. */
export function verdictLine(v: Verdict, accountName: string): string {
  switch (v.kind) {
    case 'no_account': return 'No LinkedIn account is connected to this brand.';
    case 'needs_reconnect': return `LinkedIn (${accountName}) needs reconnecting now.`;
    case 'expired': return `LinkedIn (${accountName}) access has expired. Reconnect it.`;
    case 'expiring': return `LinkedIn (${accountName}) access ends in ${v.daysLeft} day${v.daysLeft === 1 ? '' : 's'}. Reconnect it before then.`;
    default: return v.daysLeft === null ? `LinkedIn (${accountName}) is connected.` : `LinkedIn (${accountName}) is connected; access ends in ${v.daysLeft} days.`;
  }
}

/** The plain-text email. Times in Central. */
export function reconnectEmail(v: Verdict, accountName: string, brandName: string, reconnectUrl: string, expiresAt: Date | string | null): { subject: string; text: string } {
  const when = expiresAt
    ? new Date(expiresAt).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }) + ' Central'
    : 'unknown';
  return {
    subject: `Reconnect LinkedIn for ${brandName}`,
    text: [
      verdictLine(v, accountName),
      '',
      `Brand: ${brandName}`,
      `Access ends: ${when}`,
      '',
      v.kind === 'expiring'
        ? 'Posts still publish until then; after that, approved posts for this brand wait until it is reconnected.'
        : 'Until it is reconnected, approved posts for this brand cannot publish.',
      `Reconnect here: ${reconnectUrl}`,
    ].join('\n'),
  };
}
