/**
 * portalToken.ts: the one rule for the sign-in token an emailed portal link carries. Lifted out of
 * participantService.requestMagicLink so every email with a sign-in link follows it.
 *
 * REUSE a link that still works instead of replacing it.
 *
 * Minting unconditionally made every request kill the previous link, and the
 * student cannot see that happen. Support ticket 20336934: two links were
 * issued 32 seconds apart and BOTH emails display "9:27 AM", so only the
 * second worked and nothing distinguished them. She clicked the dead one
 * eight times. Her Saturday burst was 5 links in 5 minutes. Telling people
 * "only the newest email works" (PortalVerifyPage) cannot be acted on when
 * two emails share a minute - the only real fix is for the older one to work.
 *
 * This also makes the operation idempotent, which CLAUDE.md requires of any
 * side-effecting path: asking twice now sends the same link twice, instead of
 * invalidating the first as a side effect of the second.
 *
 * It does NOT extend a credential's life. The expiry is left exactly as
 * minted, so a token still dies 24h after it was first issued no matter how
 * often a link is requested - repeated requests cannot keep one alive. And
 * exactly one token is live per enrollment either way, so the exposure is
 * unchanged; what changes is only whether the student can tell which email
 * holds it.
 *
 * REUSE_MIN_REMAINING_MS is why this is not simply "reuse if not expired": a
 * token with four minutes left is technically live and useless in an email
 * that may sit unread for an hour. Below the floor, mint a fresh one.
 */
import crypto from 'crypto';

export const REUSE_MIN_REMAINING_MS = 60 * 60 * 1000; // 1 hour
export const PORTAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface TokenHolder {
  portal_token?: string | null;
  portal_token_expires_at?: Date | string | null;
  update(values: { portal_token: string; portal_token_expires_at: Date }): Promise<unknown>;
}

/**
 * SC8.3 options, both off by default so every existing caller keeps the rule above.
 * - `fresh`: always mint, never reuse (the card signup's link must be its own, short-lived one).
 * - `ttlMs`: the lifetime of a minted token (default 24 h). Not applied to a reused token.
 */
export interface PortalTokenOptions { fresh?: boolean; ttlMs?: number }

export async function ensurePortalToken(enrollment: TokenHolder, opts: PortalTokenOptions = {}): Promise<{ token: string; reused: boolean }> {
  const expiry = enrollment.portal_token_expires_at ? new Date(enrollment.portal_token_expires_at) : null;
  if (!opts.fresh && enrollment.portal_token && expiry && expiry.getTime() - Date.now() > REUSE_MIN_REMAINING_MS) {
    return { token: String(enrollment.portal_token), reused: true };
  }
  const ttl = typeof opts.ttlMs === 'number' && opts.ttlMs > 0 ? opts.ttlMs : PORTAL_TOKEN_TTL_MS;
  const token = crypto.randomUUID();
  await enrollment.update({ portal_token: token, portal_token_expires_at: new Date(Date.now() + ttl) });
  return { token, reused: false };
}
