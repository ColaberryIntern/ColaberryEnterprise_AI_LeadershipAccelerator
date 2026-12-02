/**
 * Who Maya's nurture programme may contact, and who it must leave alone (Ali, 2026-12-01).
 *
 * The ask, refined twice in one conversation, and the final wording is what this implements:
 *
 *   "Maya should be sending an email to all people with no paid accounts an email every 3 days."
 *   "...this should only go to explorer's that aren't in a campaign. Once they pay and get into a
 *    batch, they are no longer sent by this process. Once they are added in any campaign, they are
 *    excluded from this process."
 *
 * This module is the AUDIENCE RULE and nothing else. It composes nothing, queues nothing and sends
 * nothing: it answers "may this process contact this person right now, and if not, why not". The
 * send path stays behind `sendEmail`'s review mode and the Outbound approvals screen.
 *
 * ── "PAID" IS NOT "HAS AN ENROLLMENT", AND THE DIFFERENCE IS THE WHOLE AUDIENCE ──
 *
 * Measured on production 2026-12-01. **All 1,306 Explorers hold an ACTIVE enrollment**: 1,277 at
 * `payment_status = 'pending'` and 29 at `'paid'`. Being an Explorer IS having an unpaid signup, so
 * reading "no paid account" as "no enrollment record" makes the audience **permanently empty** -
 * not small, empty, today and for every future arrival. It was measured at exactly 0 before this
 * rule was written.
 *
 * So `paid` means money: `amount_paid > 0`, or `payment_status = 'paid'`, or an active
 * subscription. That is 29 Explorers rather than 1,306, and it is the only reading of Ali's
 * sentence that is not an empty set. "Once they pay and get into a batch" is the same 29.
 *
 * The same trap waits in the wider lead base: of 519 leads that arrived in 30 days with an active
 * enrollment, **4 had paid**. A rule built on the enrollment record excludes the exact people this
 * programme exists to reach.
 *
 * ── CONSENT IS A SEPARATE FLAG FROM UNSUBSCRIBED, AND IT IS THE BIGGER ONE ──
 *
 * `leads.consent_contact` is not "has not unsubscribed". It is consent never granted or since
 * withdrawn, and it is the flag `evaluateSend` actually enforces at compose time. An audience rule
 * that omits it reports people it will never compose for.
 *
 * Measured on production 2026-12-02, and the gap was large enough to invalidate a report that had
 * already been given to Ali: of 1,308 Explorers, **973 have `consent_contact = false`** - the
 * majority. Of the 810 this rule called eligible WITHOUT this check, **589 (72.7%) would have been
 * blocked** at compose time, leaving 221. The reported audience was overstated about 3.7x.
 *
 * Nothing improper would have been sent, because `evaluateSend` refuses before the ledger claim and
 * the queue. The defect was in the REPORTING, which is its own kind of harm: a shadow report that
 * overstates reach by 3.7x is the number somebody quotes in a decision.
 *
 * It was found by trying to queue one test message to Ali's own address and being refused
 * `consent_revoked` - his own lead carries the flag. The guard working is what exposed the rule
 * not matching it.
 *
 * ── "IN A CAMPAIGN" MEANS ANY CAMPAIGN, BY ALI'S EXPLICIT CHOICE ────────────
 *
 * An earlier draft scoped this to a RUNNING campaign, because `campaign_leads` holds 22,093
 * completed memberships and excluding all of them would have suppressed more than half the wider
 * lead base. Ali then narrowed the audience to Explorers and said "once they are added in any
 * campaign, they are excluded", which settles it: membership alone excludes, whatever its status
 * and whatever the campaign's. Inside the Explorer population that is 491 of 1,306, not a
 * catastrophe, and it is the stricter and safer of the two readings.
 *
 * ── THE EXPLORER CHECK IS IN THE RULE, NOT ONLY IN THE QUERY ────────────────
 *
 * `not_an_explorer` is the first exclusion rather than a WHERE clause in whatever query feeds this.
 * A caller that one day passes the whole `leads` table would otherwise silently widen the audience
 * from ~810 to ~23,000 with no test failing anywhere. The base population is part of the rule.
 *
 * ── THE ORDER OF THE CHECKS IS PART OF THE CONTRACT ─────────────────────────
 *
 * The first matching reason wins and the rest are not evaluated, so a funnel built from these
 * counts sums to the population with no double counting. The order runs from the most absolute to
 * the most temporary: not in the programme at all, then no address, then a permanent opt-out, then
 * a state (paid), then a this-month fact (a campaign), then a this-week one (a recent contact).
 *
 * Changing the order changes which reason a person is reported under, never whether they are
 * excluded. `nurtureExclusions` returns every reason for exactly that case.
 */

/** The cadence Ali asked for. Named because it is the convention, not an arbitrary number. */
export const NURTURE_CADENCE_DAYS = 3;

/** Why this process is leaving somebody alone. Ordered as the checks run. */
export type NurtureExclusion =
  | 'not_an_explorer'
  | 'no_email'
  | 'unsubscribed'
  | 'no_contact_consent'
  | 'paid'
  | 'in_any_campaign'
  | 'contacted_recently';

/** Every reason, in the order they are checked, for building a funnel or a legend. */
export const NURTURE_EXCLUSIONS: readonly NurtureExclusion[] = Object.freeze([
  'not_an_explorer',
  'no_email',
  'unsubscribed',
  'no_contact_consent',
  'paid',
  'in_any_campaign',
  'contacted_recently',
]);

/** One person, as the audience query returns them. No PII beyond the address the send needs. */
export interface NurtureCandidate {
  leadId: number;
  email: string | null;
  /** A row in `explorer_journey_profiles`. The programme is Explorers only. */
  isExplorer: boolean;
  /** `leads.status`; 'unsubscribed' is authoritative on its own. */
  leadStatus: string | null;
  /** A row in `unsubscribe_events`. Checked separately because the two can disagree. */
  hasUnsubscribeEvent: boolean;
  /**
   * `leads.consent_contact`. NOT the same thing as "has not unsubscribed": this is consent never
   * granted or since withdrawn, and it is the flag `evaluateSend` actually enforces at compose time.
   */
  hasContactConsent: boolean;
  /**
   * MONEY, not a signup: `amount_paid > 0` or `payment_status = 'paid'`.
   * Named `hasPaidEnrollment` rather than `hasEnrollment` so the distinction cannot be lost in a
   * later edit - that rename is the difference between 810 people and 0.
   */
  hasPaidEnrollment: boolean;
  /** `subscriptions.status = 'active'`, the other way somebody is paying. */
  hasActiveSubscription: boolean;
  /** ANY row in `campaign_leads`, whatever its status and whatever the campaign's. */
  inAnyCampaign: boolean;
  /** Last contact from any channel, as the journey profile records it. */
  lastContactedAt: Date | null;
}

const DAY_MS = 86_400_000;

/** Whole days between a past timestamp and now. Null when never contacted. */
export function daysSinceContact(c: Pick<NurtureCandidate, 'lastContactedAt'>, now: Date): number | null {
  if (!c.lastContactedAt) return null;
  const ms = now.getTime() - new Date(c.lastContactedAt).getTime();
  // A future timestamp is treated as "just contacted" rather than as a negative age. Clock skew or
  // a bad import must not make somebody eligible EARLIER than the cadence allows.
  return Math.floor(ms / DAY_MS);
}

/**
 * The first reason this person is out, or null when the process may contact them.
 *
 * Pure. Takes `now` rather than reading the clock, because a rule that reads the clock cannot be
 * tested at a boundary, and this one has a boundary that matters: day 2 is too soon, day 3 is not.
 */
export function nurtureExclusion(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): NurtureExclusion | null {
  if (!c.isExplorer) return 'not_an_explorer';
  if (!c.email || !c.email.trim()) return 'no_email';
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) return 'unsubscribed';
  if (!c.hasContactConsent) return 'no_contact_consent';
  if (c.hasPaidEnrollment || c.hasActiveSubscription) return 'paid';
  if (c.inAnyCampaign) return 'in_any_campaign';

  const since = daysSinceContact(c, now);
  // Never contacted is eligible: `null` is not "0 days ago".
  if (since !== null && since < cadenceDays) return 'contacted_recently';

  return null;
}

/**
 * EVERY reason, not just the first. For a report that wants to say a person is both paid and in a
 * campaign, and for proving the ordering changes only the label, never who is excluded.
 */
export function nurtureExclusions(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
): NurtureExclusion[] {
  const out: NurtureExclusion[] = [];
  if (!c.isExplorer) out.push('not_an_explorer');
  if (!c.email || !c.email.trim()) out.push('no_email');
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) out.push('unsubscribed');
  if (!c.hasContactConsent) out.push('no_contact_consent');
  if (c.hasPaidEnrollment || c.hasActiveSubscription) out.push('paid');
  if (c.inAnyCampaign) out.push('in_any_campaign');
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
 * `due + sum(excluded) === total` is an invariant the test asserts, because a funnel whose parts do
 * not sum to the population is the kind of report that gets quoted in a decision and is wrong.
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
