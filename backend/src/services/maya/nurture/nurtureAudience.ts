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
 * ── CONSENT IS `consent_records`, NOT `leads.consent_contact` ───────────────
 *
 * This exclusion was first written against `leads.consent_contact` and that was WRONG, in a way
 * worth leaving on the record because the wrong version is the intuitive one.
 *
 * `consent_contact` is documented in `v1LeadSchema.ts` as being "about this inquiry: buying a
 * course or asking a question", explicitly distinct from marketing consent. It is
 * `NOT NULL DEFAULT FALSE` and the public lead route does not write it, so it reads false for
 * almost everybody: 973 of 1,308 Explorers. Excluding on it cut the audience from 810 to 221 and
 * was reported to Ali as a 3.7x correction. It was not a correction; it was a new defect.
 *
 * What `assertConsentForSend` actually enforces is `consent_records`, and for EMAIL the policy
 * (consentService.ts) is:
 *   - a current `revoked` record  -> BLOCK
 *   - a `granted` record          -> allow
 *   - NO record, US/CA/unknown    -> ALLOW, on the CAN-SPAM opt-out basis
 *   - NO record, EU/UK            -> block
 *
 * So the absence of consent is not a block for email, which is exactly what Ali said when he
 * pushed back: "we get consent from these people on our website to a very minimum email them.
 * They are the ones that gave us their information."
 *
 * Measured 2026-12-02: **7 of 1,309** Explorers carry a revoked email record, not 973. The
 * audience is 810, the number before the wrong exclusion was added.
 *
 * The lesson is narrow: a field named for consent is not the consent gate. Find what the SEND PATH
 * reads and mirror that, because the audience rule's only job is to predict what the send path
 * will do.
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

/**
 * Where the sequence ENDS (Ali, 2026-12-02: "exit condition 20 emails which should take about 60
 * days"). Both halves of that sentence are kept, because the second is a consequence of the first
 * and the cadence, not an independent setting.
 *
 * This is what makes the programme BOUNDED. Without it the population only accumulates: forward-only
 * arrivals at 3.63/day reach 442 emails a day by one year and keep climbing, because nobody ever
 * leaves. With an exit at 20, a person is in the programme for 60 days and then done forever, so the
 * population settles at `arrivals x 60` and the daily send settles at `arrivals x 20`. It stops
 * growing instead of compounding.
 */
export const NURTURE_MAX_EMAILS = 20;

/**
 * How long the sequence takes, derived rather than typed: 20 emails, one every 3 days, is 60 days.
 *
 * Derived because Ali stated both numbers and they have to agree. Writing 60 as its own constant
 * would let a cadence change to 7 silently turn "about 60 days" into 140 while the comment still
 * said 60. A test asserts this equals 60 so the claim cannot drift from the arithmetic.
 */
export const NURTURE_SEQUENCE_DAYS = NURTURE_MAX_EMAILS * NURTURE_CADENCE_DAYS;

/** Why this process is leaving somebody alone. Ordered as the checks run. */
export type NurtureExclusion =
  | 'not_an_explorer'
  | 'no_email'
  | 'synthetic'
  | 'unsubscribed'
  | 'consent_revoked'
  | 'paid'
  | 'in_any_campaign'
  | 'sequence_complete'
  | 'contacted_recently';

/** Every reason, in the order they are checked, for building a funnel or a legend. */
export const NURTURE_EXCLUSIONS: readonly NurtureExclusion[] = Object.freeze([
  'not_an_explorer',
  'no_email',
  'synthetic',
  'unsubscribed',
  'consent_revoked',
  'paid',
  'in_any_campaign',
  'sequence_complete',
  'contacted_recently',
]);

/** One person, as the audience query returns them. No PII beyond the address the send needs. */
export interface NurtureCandidate {
  leadId: number;
  email: string | null;
  /**
   * A test fixture rather than a person, per `isSyntheticContactEmail`.
   *
   * PASSED IN, NOT COMPUTED HERE. That helper reads `CAMPAIGN_TEST_EMAIL_DOMAIN` from config, and
   * this module imports nothing on purpose - every other field on this type is likewise a fact the
   * caller has already established. Required rather than optional so adding a caller cannot skip
   * the question and silently inherit `undefined`, which would read as "is a person".
   *
   * WHY IT IS HERE AT ALL. The e2e suite signs up real `free_signup` leads in PRODUCTION, so 56 of
   * the 1,321 Explorer profiles are fixtures (measured 2026-12-02). The Governor already refuses
   * them - all 112 fixture decisions ever recorded selected WAIT and not one produced an email -
   * but this module is a separate audience rule with its own consumers, and it had no such check.
   * Fixing it before a sender is built on it is cheaper than fixing it after.
   */
  isSyntheticEmail: boolean;
  /** A row in `explorer_journey_profiles`. The programme is Explorers only. */
  isExplorer: boolean;
  /** `leads.status`; 'unsubscribed' is authoritative on its own. */
  leadStatus: string | null;
  /** A row in `unsubscribe_events`. Checked separately because the two can disagree. */
  hasUnsubscribeEvent: boolean;
  /**
   * A CURRENT `revoked` record in `consent_records` for the email channel. This, not
   * `leads.consent_contact`, is what `assertConsentForSend` actually blocks on.
   */
  hasRevokedEmailConsent: boolean;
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
  /**
   * How many nurture emails this person has already been sent, counted from the ledger. Not "emails
   * from Colaberry": only this programme's, because the exit is this programme's.
   */
  nurtureEmailsSent: number;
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
  maxEmails: number = NURTURE_MAX_EMAILS,
): NurtureExclusion | null {
  if (!c.isExplorer) return 'not_an_explorer';
  if (!c.email || !c.email.trim()) return 'no_email';
  // Checked beside `no_email` because both answer the same question - there is no person at this
  // address - and before consent, so a fixture is never counted as an unsubscribe or a revocation.
  if (c.isSyntheticEmail) return 'synthetic';
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) return 'unsubscribed';
  if (c.hasRevokedEmailConsent) return 'consent_revoked';
  if (c.hasPaidEnrollment || c.hasActiveSubscription) return 'paid';
  if (c.inAnyCampaign) return 'in_any_campaign';
  // Finished, and finished is permanent for this programme, so it is checked before the
  // this-week question of whether they were contacted recently.
  if (c.nurtureEmailsSent >= maxEmails) return 'sequence_complete';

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
  maxEmails: number = NURTURE_MAX_EMAILS,
): NurtureExclusion[] {
  const out: NurtureExclusion[] = [];
  if (!c.isExplorer) out.push('not_an_explorer');
  if (!c.email || !c.email.trim()) out.push('no_email');
  if (c.isSyntheticEmail) out.push('synthetic');
  if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) out.push('unsubscribed');
  if (c.hasRevokedEmailConsent) out.push('consent_revoked');
  if (c.hasPaidEnrollment || c.hasActiveSubscription) out.push('paid');
  if (c.inAnyCampaign) out.push('in_any_campaign');
  if (c.nurtureEmailsSent >= maxEmails) out.push('sequence_complete');
  const since = daysSinceContact(c, now);
  if (since !== null && since < cadenceDays) out.push('contacted_recently');
  return out;
}

/** Whether the process may contact this person right now. */
export function isNurtureDue(
  c: NurtureCandidate,
  now: Date,
  cadenceDays: number = NURTURE_CADENCE_DAYS,
  maxEmails: number = NURTURE_MAX_EMAILS,
): boolean {
  return nurtureExclusion(c, now, cadenceDays, maxEmails) === null;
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
  maxEmails: number = NURTURE_MAX_EMAILS,
): NurtureFunnel {
  const excluded = Object.fromEntries(
    NURTURE_EXCLUSIONS.map((r) => [r, 0]),
  ) as Record<NurtureExclusion, number>;
  let due = 0;
  for (const p of people) {
    const reason = nurtureExclusion(p, now, cadenceDays, maxEmails);
    if (reason === null) due += 1;
    else excluded[reason] += 1;
  }
  return { total: people.length, due, excluded };
}
