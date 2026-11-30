import * as crypto from 'crypto';

/**
 * Authentication for `POST /api/webhook/ghl/sms-reply`, which was open to the
 * internet until 2026-11-30.
 *
 * WHY THIS MATTERS MORE THAN A MISSING-AUTH TICKET USUALLY DOES. The handler
 * behind that route does not merely record an inbound message. Given a
 * `contactId` that matches a lead's `ghl_contact_id` and a `message`, it will:
 *
 *   - interpolate the attacker's `message` straight into the prompt it sends to
 *     the model, then push the model's output to GHL as an SMS to that lead, so
 *     the body of an outbound text to a real person is attacker-influenced;
 *   - permanently suppress a real lead if `message` contains a STOP keyword; and
 *   - spend model tokens on every request.
 *
 * So the route is a send primitive and an opt-out primitive, not a logging
 * endpoint, and it needs a shared secret in front of it.
 *
 * WHY THE UNCONFIGURED POSTURE IS THE OPPOSITE OF `synthflowWebhookAuth`, WHICH
 * IS DELIBERATE AND IS NOT A BUG. That module fails CLOSED: with no token set,
 * production refuses every request. It can afford to, because WE build the
 * Synthflow webhook URL ourselves in `synthflowService`, appending `?token=` to
 * it, so setting the environment variable is sufficient on its own and the
 * caller updates itself.
 *
 * Nothing of the sort is true here. This webhook's URL lives in the GoHighLevel
 * workflow configuration, in a sub-account we do not administer. We cannot add a
 * token to the caller's URL from this repo. Failing closed would therefore take
 * the live inbound reply path down the moment this deploys, and keep it down
 * until somebody edits a third party's workflow, which is a worse outcome than
 * the status quo and would be caused by the very change meant to improve it.
 *
 * The posture is therefore: enforce if and only if a token is configured.
 * Switching it on is a two-step sequence, in this order:
 *
 *   1. The GHL workflow's webhook URL gains the shared secret, preferably as the
 *      `X-Webhook-Token` header and otherwise as `?token=`.
 *   2. `GHL_WEBHOOK_TOKEN` is set to the same value on the production backend.
 *
 * Until step 2, the route behaves exactly as it does today and
 * `handleGhlSmsReply` logs one `webhook_auth_unenforced` warning per request, so
 * the open state is visible in the logs rather than silent. This module is the
 * mechanism; the decision to switch it on is a production environment change and
 * belongs to the owner, not to this code.
 *
 * A HEADER IS PREFERRED OVER THE QUERY STRING, and both are accepted because a
 * GHL workflow step may only offer a URL field. A secret in a query string is
 * written to every access log and proxy log it passes through, so the header is
 * the better of the two; the query form exists so that being unable to send a
 * header is not a reason to leave the route open.
 */

/** Lower case, because Node lower cases incoming header names. */
export const GHL_WEBHOOK_TOKEN_HEADER = 'x-webhook-token';

/**
 * The shape this module needs from a request. Deliberately not `express.Request`:
 * the check is pure and testable without constructing one.
 */
export interface TokenBearingRequest {
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
}

/**
 * The token the caller presented, header first. Returns `''` when none was sent,
 * which is distinct from a wrong one only in the logs, never in the verdict.
 */
export function presentedToken(req: TokenBearingRequest): string {
  const header = req.headers?.[GHL_WEBHOOK_TOKEN_HEADER];
  // A repeated header arrives as an array. Taking the first is arbitrary but
  // bounded; a caller sending two different tokens is not one we want to admit.
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (typeof fromHeader === 'string' && fromHeader.length > 0) return fromHeader;

  const fromQuery = req.query?.token;
  if (typeof fromQuery === 'string' && fromQuery.length > 0) return fromQuery;

  return '';
}

/**
 * Whether this request may proceed.
 *
 * `configured` empty means not enforced: see the posture note above. Otherwise
 * the comparison is constant time, so the route does not leak the secret one
 * character at a time to somebody timing their requests.
 */
export function ghlWebhookTokenOk(configured: string, presented: unknown): boolean {
  if (!configured) return true;

  const given = Buffer.from(String(presented ?? ''));
  const expected = Buffer.from(configured);

  // `timingSafeEqual` throws on a length mismatch, so the lengths are compared
  // first. That does leak the secret's length, which is not worth defending:
  // the length of a random token tells an attacker nothing useful.
  if (given.length !== expected.length) return false;

  return crypto.timingSafeEqual(given, expected);
}

/** True when no token is configured, so the caller can say so in its logs. */
export function ghlWebhookAuthEnforced(configured: string): boolean {
  return Boolean(configured);
}
