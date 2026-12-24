/**
 * checkoutOffers — the price offers a subscription checkout applies, pulled out of
 * subscriptionService (over the 500-line ceiling) so that file stops growing.
 *
 *  - applyFlashOffer: grants the alumni / Open House flash 50% annual credit when the
 *    member qualifies. Best-effort; a failure never blocks a checkout.
 *  - resolveTransitionTerms + appliedSurchargeCents: the Dec 2026 transition offer
 *    (billing/transitionOffer). For an annual checkout with offer=transition by
 *    someone on the list, it grants the 50% credit and returns the one-time $105
 *    contract release. A list member who is not a genuine alumnus owes the release
 *    on ANY annual checkout, so abandoning the $999 link and coming back without it
 *    can not buy the half-price year alone. The release is only charged when the
 *    alumni credit is actually applied to that charge, so a failed grant can never
 *    mean $1,788 + $105. Any failure returns no surcharge: never an overcharge.
 *  - afterTransitionPaid: on first activation of a checkout that carried the
 *    release, emails Taiwo to end the old contract (Ali's decision, 2026-12-12).
 *  - transitionEligible: drives the portal's $999 offer card.
 *
 * Services are loaded lazily: they query the database directly, and
 * subscriptionService is unit-tested against mocked models.
 *
 * Failure modes handled: settings read failure, credit grant failure, alert email
 * failure (all logged with error_class, all fall back to the plain checkout or no
 * alert). Not handled here: ending the old PaySimple schedule itself, which stays a
 * human step for Taiwo.
 */
import { ALUMNI_REASON } from '../alumniDiscountRules';
import {
  TRANSITION_RELEASE_CENTS, onTransitionList, transitionApplies, isTransitionOfferOpen,
} from './transitionOffer';

function warn(event: string, error_class: string, context: Record<string, unknown>): void {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure', error_class, context }));
}

/** Grant any annual offer this member qualifies for, as an account credit the
 *  checkout then applies. Alumni first: it lasts to 31 Jan 2027, while a flash
 *  offer closes the same night, and the two never stack. */
export async function applyFlashOffer(enrollmentId: string, nowMs: number): Promise<void> {
  if (process.env.JEST_WORKER_ID) return;
  try { const { ensureAlumniCredit } = await import('../alumniDiscountService'); await ensureAlumniCredit(enrollmentId, nowMs); }
  catch (err: any) { console.error('[Subscription] alumni offer check failed (non-fatal):', err?.message); }
  try { const { ensureFlashCredit } = await import('../openHouseFlashDiscountService'); await ensureFlashCredit(enrollmentId, nowMs); }
  catch (err: any) { console.error('[Subscription] flash offer check failed (non-fatal):', err?.message); }
}

export interface TransitionTerms {
  /** One-time cents owed on THIS charge if the alumni credit is applied (0 = none). */
  surchargeCents: number;
}

const NONE: TransitionTerms = { surchargeCents: 0 };

export interface TransitionDeps {
  onList(email: string | null | undefined): Promise<boolean>;
  grantCredit(enrollmentId: string, nowMs: number): Promise<unknown>;
  isGenuineAlumni(email: string): Promise<boolean>;
}

const defaultTransitionDeps: TransitionDeps = {
  onList: (email) => onTransitionList(email),
  async grantCredit(enrollmentId, nowMs) {
    const { ensureAlumniCredit } = await import('../alumniDiscountService');
    return ensureAlumniCredit(enrollmentId, nowMs, undefined, { evidence: 'transition_list' });
  },
  async isGenuineAlumni(email) {
    const { isGenuineAlumni } = await import('../alumniDiscountService');
    return isGenuineAlumni(email);
  },
};

/** The transition-offer terms for this checkout, granting the 50% credit when the offer is used. */
export async function resolveTransitionTerms(
  enrollment: { id: string; email?: string | null },
  plan: string,
  offer: string | null | undefined,
  nowMs: number,
  deps: TransitionDeps = defaultTransitionDeps,
): Promise<TransitionTerms> {
  if (plan !== 'annual' || !isTransitionOfferOpen(nowMs)) return NONE;
  try {
    const onList = await deps.onList(enrollment.email);
    if (!onList) return NONE;
    if (transitionApplies({ offer, plan, onList, nowMs })) {
      await deps.grantCredit(enrollment.id, nowMs);
      return { surchargeCents: TRANSITION_RELEASE_CENTS };
    }
    // No offer on this checkout: a genuine alumnus keeps the plain alumni price.
    if (await deps.isGenuineAlumni(String(enrollment.email || ''))) return NONE;
    return { surchargeCents: TRANSITION_RELEASE_CENTS };
  } catch (err: any) {
    warn('transition_offer_terms_failed', 'UpstreamUnavailable', { enrollment_id: enrollment.id, message: String(err?.message || '').slice(0, 200) });
    return NONE;
  }
}

/** The surcharge to add to this charge: only when the alumni 50% credit is among the applied rows. Pure. */
export function appliedSurchargeCents(
  terms: TransitionTerms,
  creditRows: ReadonlyArray<{ id: string; reason?: string | null }>,
  appliedIds: ReadonlyArray<string>,
): number {
  if (!(terms.surchargeCents > 0)) return 0;
  const alumniApplied = creditRows.some((r) => appliedIds.includes(r.id) && r.reason === ALUMNI_REASON);
  return alumniApplied ? terms.surchargeCents : 0;
}

/** After a subscription first activates: if it carried the release, email Taiwo. Never throws. */
export async function afterTransitionPaid(
  sub: { enrollment_id: string; payment_ref: string; amount_cents: number; applied_credit_cents?: number | null; surcharge_cents?: number | null },
  enrollment: { full_name?: string | null; email?: string | null } | null,
  paidAmount?: number,
): Promise<'sent' | 'failed' | 'skipped'> {
  const surcharge = Number(sub.surcharge_cents) || 0;
  if (surcharge <= 0) return 'skipped';
  try {
    const { notifyTransitionPaid } = await import('./transitionOffer');
    const expected = sub.amount_cents - (Number(sub.applied_credit_cents) || 0) + surcharge;
    return await notifyTransitionPaid({
      name: enrollment?.full_name || null,
      email: enrollment?.email || null,
      enrollmentId: sub.enrollment_id,
      paidCents: typeof paidAmount === 'number' && paidAmount > 0 ? Math.round(paidAmount * 100) : expected,
      paymentRef: sub.payment_ref,
    });
  } catch (err: any) {
    warn('transition_offer_paid_notify_failed', 'UpstreamUnavailable', { enrollment_id: sub.enrollment_id, message: String(err?.message || '').slice(0, 200) });
    return 'failed';
  }
}

/** Whether the portal should show this member the transition offer. Never throws. */
export async function transitionEligible(email: string | null | undefined, nowMs: number): Promise<boolean> {
  if (process.env.JEST_WORKER_ID) return false;
  try {
    const { isTransitionEligible } = await import('./transitionOffer');
    return await isTransitionEligible(email, nowMs);
  } catch (err: any) {
    warn('transition_offer_eligibility_failed', 'UpstreamUnavailable', { message: String(err?.message || '').slice(0, 200) });
    return false;
  }
}

/** What the portal plans page shows for the offer: the $999 card, and the $105 a plain
 *  annual checkout would add for a list member already holding the transition credit. */
export async function transitionView(
  enrollment: { id: string; email?: string | null },
  hasAlumniCredit: boolean,
  nowMs: number,
): Promise<{ transition_offer_eligible: boolean; annual_surcharge_cents: number }> {
  const transition_offer_eligible = await transitionEligible(enrollment.email, nowMs);
  const annual_surcharge_cents = transition_offer_eligible && hasAlumniCredit
    ? (await resolveTransitionTerms(enrollment, 'annual', null, nowMs)).surchargeCents : 0;
  return { transition_offer_eligible, annual_surcharge_cents };
}
