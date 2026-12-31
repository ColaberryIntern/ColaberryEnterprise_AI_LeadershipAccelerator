/**
 * The test-invite form on /free-workspace: what a submit answers. Pure, so it is tested alone.
 *
 * THE FORM SENDS NOTHING, BY DESIGN, AND THAT IS THE EXISTING BEHAVIOR. WS2.6 asked for the form
 * to keep posting to the endpoint it uses today. Re-verified on 2026-12-30: there is none.
 *   - TryV2 (live /free-workspace before this port) had no form and made no request.
 *   - The live workspace's invite form (ManagementPreviewPage, /try) keeps invitees in local state
 *     and makes no request (`addInvite`).
 *   - Every invite endpoint in the backend (/api/portal/org/invites, /api/portal/client/team/invite,
 *     the training invites) requires a signed-in manager; an anonymous marketing page cannot call
 *     them, and a new public endpoint that emails any address typed into it is a security
 *     decision this port does not make.
 *   - Aleem's try.html says the same in its script: "the invite form is a demonstration and sends
 *     nothing", and answers with the message below.
 * So the form answers in place and makes no network request. TryV2.test.tsx asserts that no
 * request leaves the page, on a valid, an invalid and a double submit.
 *
 * Failure modes handled: empty, malformed or over-long address (the invalid answer, the field is
 * marked invalid). Not handled: none needed, as nothing is sent and nothing can fail upstream.
 */

/** The longest address SMTP carries (RFC 5321 path limit less the angle brackets). */
export const EMAIL_MAX = 254;

/** His shape check (kit src/js/site.js): something@something.something, no spaces. */
const SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type InviteAnswer =
  | { readonly kind: 'preview'; readonly message: string }
  | { readonly kind: 'invalid'; readonly message: string };

export const INVALID_MESSAGE = 'Enter a work email, like name@company.com.';

export function previewMessage(email: string): string {
  return `This is a preview on sample data, so no invite was sent. In your own account this invites ${email}.`;
}

/** The answer to one submit. Same input, same answer: a second submit changes nothing. */
export function checkInvite(raw: string): InviteAnswer {
  const email = raw.trim();
  if (email.length === 0 || email.length > EMAIL_MAX || !SHAPE.test(email)) {
    return { kind: 'invalid', message: INVALID_MESSAGE };
  }
  return { kind: 'preview', message: previewMessage(email) };
}
