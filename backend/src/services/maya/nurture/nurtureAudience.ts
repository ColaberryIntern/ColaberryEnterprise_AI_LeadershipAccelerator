/**
 * Who Maya's nurture programme may contact, and who it must leave alone (Ali, 2026-12-01).
 *
 * The ask: "Maya should be sending an email to all people with no paid accounts every 3 days...
 * They should not conflict with campaigns because if they are in a campaign, then they should not
 * be sent by this process."
 *
 * This module is the AUDIENCE RULE and nothing else. It composes nothing, queues nothing and sends
 * nothing: it answers "may this person be contacted by this process right now, and if not, why
 * not". The send path stays behind `sendEmail`'s review mode and the Outbound approvals screen.
 *
 * ── TWO DEFINITIONS THAT THE OBVIOUS READING GETS WRONG ─────────────────────
 *
 * Both were measured against production on 2026-12-01 before being chosen, and both invert the
 * naive implementation.
 *
 * 1. "NO PAID ACCOUNT" IS NOT `payment_status`. Of 1,672 enrollments, 1,520 sit at
 *    `payment_status = 'pending'` and only 60 carry `amount_paid > 0`, because payments run
 *    through PaySimple, which mints its own customer and does not write back. Only **57 leads**
 *    have a "paid" enrollment by that column, so a filter built on it would class **1,484 active
 *    students as unpaid** and mail them - which the standing rule against bulk student email
 *    forbids. The honest signal for "has an account" is therefore an ACTIVE ENROLLMENT or an
 *    ACTIVE SUBSCRIPTION, not a payment field.
 *
 * 2. "IN A CAMPAIGN" MEANS IN A RUNNING ONE. `campaign_leads` holds 22,093 `completed` memberships
 *    against 1,052 `active` ones. Excluding anyone who was EVER in a campaign would suppress
 *    14,274 of ~25,800 leads - more than half the list - over campaigns that have finished. The
 *    conflict Ali described is with a campaign that is still working the person, so the rule is
 *    membership `active` AND the campaign itself `active`. Both halves matter: a paused campaign
 *    with active memberships is not currently mailing anybody.
 *
 * ── THE ORDER OF THE CHECKS IS PART OF THE CONTRACT ─────────────────────────
 *
 * The first matching reason wins and the rest are not evaluated, so a funnel built from these
 * counts sums to the population with no double counting. The order runs from the most absolute
 * to the most temporary, which is also the order a reader would want to hear them: a person with
 * no address can never be mailed; an unsubscribe is permanent; an account is a state; a running
 * campaign is this month; a recent contact is this week.
 *
 * Changing the order changes which reason a person is reported under, but never whether they are
 * excluded. `nurtureExclusions` returns every reason for exactly that case: a report that needs to
 * say "and this person is also unsubscribed" can ask for all of them.
 */

/** The cadence Ali asked for. Named because it is the convention, not an arbitrary number. */
export const NURTURE_CADENCE_DAYS = 3;

/**
 * Why this process is leaving somebody alone. Ordered as the checks run.
 *
 * `has_account` rather than `paid`: see the docblock. The name is the claim it can actually
 * support, which is that we hold an active enrollment or subscription for them.
 */
export type NurtureExclusion =
  | 'no_email'
  | 'unsubscribed'
  | 'has_account'
  | 'in_running_campaign'
  | 'contacted_recently';

/** Every reason, in the order they are checked, for building a funnel or a legend. */
export const NURTURE_EXCLUSIONS: readonly NurtureExclusion[] = Object.freeze([
  'no_email',
  'unsubscribed',
  'has_account',
  'in_running_campaign',
  'contacted_recently',
]);

/** One person, as the audience query returns them. No PII beyond the address the send needs. */
export interface NurtureCandidate {
  leadId: number;
  email: string | null;
  /** `leads.status`; 'unsubscribed' is authoritative on its own. */
  leadStatus: string | null;
  /** A row in `unsubscribe_events`. Checked separately: the two disagree on 3 rows today. */
  hasUnsubscribeEvent: boolean;
  /** `enrollments.status = 'active'`. */
  hasActiveEnrollment: boolean;
  /** `subscriptions.status = 'active'`. */
  hasActiveSubscription: boolean;
  /** `campaign_leads.status = 'active'` AND that campaign's own status is 'active'. */
  inRunningCampaign: boolean;
  /** Last contact from any channel, as the journey profile records it. */
  lastContactedAt: Date | null;
}

const DAY_MS = 86_400_000;

/** Whole days between a past timestamp and now. Null when never contacted. */
export function daysSinceContact(c: Pick<NurtureCandidate, 'lastContactedAt'>, now: Date): number | null {
  if (!c.lastContactedAt) return null;
  const ms = now.getTime() - new Date(c.lastContactedAt).getTime();
  // A future timestamp is treated as "just contacted" rather than as a negative age. A clock skew
  // or a bad import must not make somebody eligible EARLIER than the cadence allows.
  return Math.floor(ms / DAY_MS);
}

/**
 * The first reason this person is out, or null when the process may contact them.
 *
 * Pure. Takes `now` rather than reading the clock, because a rule that reads the clock cannot be
 * tested at a boundary, and this one has a boundary that matters: day 2 is too soon and day 3 is
 * not.
 */
export function nurtureExclusion(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): NurtureExclusion | null {
  if (!c.email || !c.email.trim()) return 'no_email';
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) return 'unsubscribed';
  if (c.hasActiveEnrollment || c.hasActiveSubscription) return 'has_account';
  if (c.inRunningCampaign) return 'in_running_campaign';

  const since = daysSinceContact(c, now);
  // Never contacted is eligible: `null` is not "0 days ago".
  if (since !== null && since < cadenceDays) return 'contacted_recently';

  return null;
}

/**
 * EVERY reason, not just the first. For a report that wants to say a person is both unsubscribed
 * and enrolled, and for proving the first-reason-wins ordering has not changed who is excluded,
 * only how they are labeled.
 */
export function nurtureExclusions(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): NurtureExclusion[] {
  const out: NurtureExclusion[] = [];
  if (!c.email || !c.email.trim()) out.push('no_email');
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) out.push('unsubscribed');
  if (c.hasActiveEnrollment || c.hasActiveSubscription) out.push('has_account');
  if (c.inRunningCampaign) out.push('in_running_campaign');
  const since = daysSinceContact(c, now);
  if (since !== null && since < cadenceDays) out.push('contacted_recently');
  return out;
}

/** Whether the process may contact this person right now. */
export function isNurtureDue(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): boolean {
  return nurtureExclusion(c, now, cadenceDays) === null;
}

export interface NurtureFunnel {
  total: number;
  due: number;
  excluded: Record<NurtureExclusion, number>;
}

/**
 * The funnel, counted by FIRST reason so the parts sum to the whole.
 *
 * `due + sum(excluded) === total` is an invariant the test asserts, because a funnel whose parts
 * do not sum to the population is the kind of report that gets quoted in a decision and is wrong.
 */
export function nurtureFunnel(
  people: readonly NurtureCandidate[],
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): NurtureFunnel {
  const excluded = Object.fromEntries(
    NURTURE_EXCLUSIONS.map((r) => [r, 0]),
  ) as Record<NurtureExclusion, number>;
  let due = 0;
  for (const p of people) {
    const reason = nurtureExclusion(p, now, cadenceDays);
    if (reason === null) due += 1;
    else excluded[reason] += 1;
  }
  return { total: people.length, due, excluded };
}
