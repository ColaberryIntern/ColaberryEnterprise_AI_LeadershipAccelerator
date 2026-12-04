import { col, fn, where as sqlWhere } from 'sequelize';
import Enrollment from '../../models/Enrollment';
import { Lead } from '../../models';

/**
 * Given a queued message's `recipient_ref`, find the enrollment an admin could open
 * read-only, or report honestly that there is none.
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────────
 *
 * The approval screen knows WHO a message is for as a `recipient_ref` such as
 * `lead:25256`. The only sanctioned way to look at that person's portal is
 * `GET /api/admin/accelerator/enrollments/:id/view-as-token`, which mints a fresh
 * read-only token per click and takes an ENROLLMENT id. There is no lead-id variant
 * and this module deliberately does not add one: a second way to mint an
 * impersonation token is exactly the thing that should not exist twice.
 *
 * So the gap is only an identifier lookup, and that is all this does.
 *
 * ── A NULL HERE IS A REAL ANSWER, NOT A FAILURE ────────────────────────────────
 *
 * Most Explorers are leads who never enrolled, so they have no portal account to
 * look at. `recipient_ref` also carries shapes that are not a person at all: the
 * emitted vocabulary is `enrollment:`, `lead:`, `org_member:` and `visitor:`
 * (identity/identifierPrecedence.ts), plus `email:` from the reply drafter and at
 * least one literal (`owner-ali`) that is neither. Returning null lets the screen
 * render plain text instead of a button that would 404 on click.
 *
 * ── WHY THE EMAIL FALLBACK IS HERE ─────────────────────────────────────────────
 *
 * `enrollments.lead_id` is a later addition and is nullable, so a person can hold
 * both a lead row and an enrollment without the FK being set. Measured against
 * production on 2026-12-04, the FK and the email match agreed on every queued
 * recipient, so the fallback currently changes nothing - it is here so that an
 * unbackfilled row degrades to "found by email" rather than to "no account".
 */

/** Only the identifier the screen needs. Deliberately not the address or the name. */
export interface RecipientEnrollment {
  enrollment_id: string | null;
}

const NONE: RecipientEnrollment = { enrollment_id: null };

/** `kind:value`, or null when the ref is not of that shape at all. */
function splitRef(ref: string): { kind: string; value: string } | null {
  const at = String(ref || '').indexOf(':');
  if (at <= 0) return null;
  const kind = ref.slice(0, at).trim().toLowerCase();
  const value = ref.slice(at + 1).trim();
  return kind && value ? { kind, value } : null;
}

const UUID = /^[0-9a-fA-F-]{36}$/;

/**
 * Find an enrollment by address, case-insensitively.
 *
 * `lower(email) = lower(:email)` rather than `iLike`: in LIKE, `_` matches any single
 * character, and underscores are ordinary in real addresses, so `a_b@x.com` passed to
 * iLike would also match `axb@x.com`. For a lookup that decides whose account an admin
 * is offered, matching the wrong person is the failure that matters.
 */
async function enrollmentByEmail(email: string): Promise<string | null> {
  const found = await Enrollment.findOne({
    where: sqlWhere(fn('lower', col('email')), email),
    attributes: ['id'],
  });
  return found ? String(found.id) : null;
}

export async function resolveRecipientEnrollment(ref: string): Promise<RecipientEnrollment> {
  const parts = splitRef(ref);
  if (!parts) return NONE;
  const { kind, value } = parts;

  // Already an enrollment. Confirmed to exist rather than passed straight through,
  // so the screen never offers to open a row that the mint endpoint would 404 on.
  if (kind === 'enrollment') {
    if (!UUID.test(value)) return NONE;
    const found = await Enrollment.findByPk(value, { attributes: ['id'] });
    return { enrollment_id: found ? String(found.id) : null };
  }

  if (kind === 'lead') {
    if (!/^\d+$/.test(value)) return NONE;
    const leadId = Number(value);

    const byFk = await Enrollment.findOne({ where: { lead_id: leadId }, attributes: ['id'] });
    if (byFk) return { enrollment_id: String(byFk.id) };

    // The fallback. A lead with no address cannot be matched, and must not turn
    // into a query for every enrollment whose email is null.
    const lead = await Lead.findByPk(leadId, { attributes: ['email'] });
    const email = String((lead as unknown as { email?: string | null })?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return NONE;

    return { enrollment_id: await enrollmentByEmail(email) };
  }

  if (kind === 'email') {
    const email = value.toLowerCase();
    if (!email.includes('@')) return NONE;
    return { enrollment_id: await enrollmentByEmail(email) };
  }

  // `org_member:` and `visitor:` have no enrollment by construction. Saying so is
  // the correct answer, not a gap to paper over.
  return NONE;
}
