import { buildUnsubscribeUrl } from '../unsubscribeTokenService';

/**
 * The footer every email Maya SENDS must carry, in plain text.
 *
 * ── WHY THIS IS NOT `wrapEmailHtml` ─────────────────────────────────────────
 *
 * The obvious fix for "Maya's emails have no unsubscribe link" is to run her body through
 * `services/email/campaignEmailWrapper.wrapEmailHtml`, which is what the campaign, Open House
 * and Explorer Growth emails use and which already ends in an unsubscribe line.
 *
 * That would be wrong here. Maya's body is PLAIN TEXT by standing rule (C122, restated in
 * `mayaEmailTransport`'s docblock, and the reason that transport passes `text:` and no `html:`
 * at all). Wrapping it would turn every one of her messages into a marketing-shaped HTML
 * document, which is the opposite of what she is: a named person writing a short note. So the
 * legal requirement is met in the register the message is already written in.
 *
 * ── WHAT CAN-SPAM ACTUALLY REQUIRES ────────────────────────────────────────
 *
 * A working opt-out mechanism and a valid physical postal address. Both are below. The
 * machine-readable half of the opt-out - the `List-Unsubscribe` header, which is what Gmail's
 * own "Unsubscribe" button reads - is set in `mayaEmailTransport` from the same URL, so a
 * recipient has three routes out: the header, the link, and replying in words.
 *
 * The URL is SIGNED (`buildUnsubscribeUrl` -> `/api/unsubscribe?lid=&sig=`), so it cannot be
 * forged to unsubscribe somebody else, and it needs no login from the person clicking it.
 *
 * ── APPLIED AT COMPOSE TIME, ON PURPOSE ────────────────────────────────────
 *
 * `mayaEmailService` claims a ledger row, queues a row for approval, and sends, all from one
 * `body`. The footer is attached before any of those, so the approver reads the exact bytes
 * that leave and the ledger record matches the message. Attaching it later - at delivery -
 * would mean Ali approves one thing and the recipient gets another.
 */

/**
 * The marker that makes a second application a no-op.
 *
 * Idempotency is not decorative here: CLAUDE.md requires every side-effecting path to be safe
 * to re-run, and `sendMayaEmailForPurpose` genuinely re-composes a body on a replay whose ledger
 * row already exists. A body carrying two postal addresses and two unsubscribe links would be a
 * visible defect in front of a real person rather than an internal one.
 */
const FOOTER_MARKER = 'Colaberry Inc., 200 Chisholm Place';

/** Where Colaberry actually is. Required in the message itself, not on a linked page. */
const POSTAL_ADDRESS = 'Colaberry Inc., 200 Chisholm Place, Suite 200, Plano, TX 75075';

/**
 * Appends the postal address and a signed unsubscribe link to a plain-text body.
 *
 * Returns the body unchanged if the footer is already present, so this is safe to call twice.
 */
export function appendMayaEmailFooter(body: string, leadId: number, recipient: string): string {
  if (body.includes(FOOTER_MARKER)) return body;
  const url = buildUnsubscribeUrl(leadId, recipient);
  // Two blank lines and a standard text-email separator, so the footer reads as a footer and
  // not as Maya's closing sentence.
  return `${body.trimEnd()}\n\n--\n${POSTAL_ADDRESS}\nTo stop these emails: ${url}\nOr reply with the word unsubscribe and I will stop.\n`;
}

/**
 * The URL on its own, for the `List-Unsubscribe` header. Separate from the body so the header
 * and the visible link can never point at different places.
 */
export function mayaUnsubscribeUrl(leadId: number, recipient: string): string {
  return buildUnsubscribeUrl(leadId, recipient);
}
