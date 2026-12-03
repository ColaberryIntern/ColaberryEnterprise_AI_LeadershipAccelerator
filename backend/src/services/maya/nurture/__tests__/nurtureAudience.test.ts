import {
  NURTURE_CADENCE_DAYS, NURTURE_EXCLUSIONS, NURTURE_MAX_EMAILS, NURTURE_SEQUENCE_DAYS, daysSinceContact, isNurtureDue,
  nurtureExclusion, nurtureExclusions, nurtureFunnel, type NurtureCandidate,
} from '../nurtureAudience';
// The rule takes `isSyntheticEmail` as a given, so the test asserts against the SAME helper every
// other roster in the repo uses. Importing it here is what makes the two unable to drift apart.
import { isSyntheticContactEmail } from '../../../leads/syntheticContacts';

/**
 * The audience rule for Maya's 3-day nurture (Ali, 2026-12-01).
 *
 * Three of these tests exist because the OBVIOUS implementation of Ali's sentence is wrong in
 * production, and only a test keeps the correct reading from being "simplified" back:
 *
 *   - `paid_means_money_not_a_signup`: all 1,306 Explorers hold an ACTIVE enrollment and only 29
 *     ever paid. Reading "no paid account" as "no enrollment" made the audience exactly 0, measured.
 *   - `any_campaign_excludes`: Ali's own words, narrowing an earlier running-campaign-only draft.
 *   - `the_programme_is_explorers_only`: the base population is part of the rule, not a WHERE
 *     clause somewhere else, or a future caller widens it from ~810 to ~23,000 silently.
 */

const NOW = new Date('2026-12-01T20:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

/** An eligible Explorer. Every test starts here and breaks exactly one thing. */
const eligible = (over: Partial<NurtureCandidate> = {}): NurtureCandidate => ({
  leadId: 1,
  email: 'someone@example.com',
  isSyntheticEmail: false,
  isExplorer: true,
  leadStatus: 'new',
  hasUnsubscribeEvent: false,
  hasRevokedEmailConsent: false,
  nurtureEmailsSent: 0,
  hasPaidEnrollment: false,
  hasActiveSubscription: false,
  inAnyCampaign: false,
  lastContactedAt: null,
  ...over,
});

describe('who the nurture may contact', () => {
  it('contacts an unpaid Explorer who is in no campaign', () => {
    expect(nurtureExclusion(eligible(), NOW)).toBeNull();
    expect(isNurtureDue(eligible(), NOW)).toBe(true);
  });

  it('never contacted is eligible, because null is not zero days ago', () => {
    // Treating a null timestamp as the epoch mails everybody forever; as today, nobody ever.
    expect(daysSinceContact(eligible({ lastContactedAt: null }), NOW)).toBeNull();
    expect(isNurtureDue(eligible({ lastContactedAt: null }), NOW)).toBe(true);
  });
});

describe('each exclusion, one at a time', () => {
  it.each([
    ['not_an_explorer', { isExplorer: false }],
    ['no_email', { email: null }],
    ['no_email', { email: '   ' }],
    ['synthetic', { isSyntheticEmail: true }],
    ['unsubscribed', { leadStatus: 'unsubscribed' }],
    ['unsubscribed', { hasUnsubscribeEvent: true }],
    ['consent_revoked', { hasRevokedEmailConsent: true }],
    ['paid', { hasPaidEnrollment: true }],
    ['paid', { hasActiveSubscription: true }],
    ['in_any_campaign', { inAnyCampaign: true }],
    ['sequence_complete', { nurtureEmailsSent: 20 }],
  ])('%s', (reason, over) => {
    expect(nurtureExclusion(eligible(over as Partial<NurtureCandidate>), NOW)).toBe(reason);
  });

  it('paid means money, not a signup', () => {
    // THE RULE THAT DECIDES THE WHOLE AUDIENCE. In production all 1,306 Explorers hold an ACTIVE
    // enrollment and 29 have paid. If this ever starts keying on the enrollment record instead of
    // the money, the audience becomes 0 - measured, not predicted. An unpaid signup is exactly who
    // this programme is for.
    const unpaidSignup = eligible({ hasPaidEnrollment: false, hasActiveSubscription: false });
    expect(nurtureExclusion(unpaidSignup, NOW)).toBeNull();

    const payer = eligible({ hasPaidEnrollment: true });
    expect(nurtureExclusion(payer, NOW)).toBe('paid');
  });

  it('consent means a REVOKED record, not a consent-looking column', () => {
    // THE CORRECTION. This exclusion was first written against `leads.consent_contact`, which is
    // the intuitive choice and the wrong one. That column means "about this inquiry" per
    // v1LeadSchema, is NOT NULL DEFAULT FALSE, and is not written by the public lead route, so it
    // reads false for 973 of 1,308 Explorers. Excluding on it cut the audience 810 -> 221 and was
    // reported as a 3.7x correction; it was a new defect.
    //
    // What the send path enforces is consent_records, and for EMAIL a missing record ALLOWS on the
    // CAN-SPAM opt-out basis. Only a current `revoked` record blocks: 7 of 1,309 Explorers.
    const revoked = eligible({ hasRevokedEmailConsent: true });
    expect(nurtureExclusion(revoked, NOW)).toBe('consent_revoked');
    expect(isNurtureDue(revoked, NOW)).toBe(false);

    // And the absence of a grant is NOT a block, which is the whole point.
    expect(nurtureExclusion(eligible({ hasRevokedEmailConsent: false }), NOW)).toBeNull();
  });

  it('any campaign excludes, not only a running one', () => {
    // Ali, explicitly: "Once they are added in any campaign, they are excluded from this process."
    // The flag carries no status, so a completed or paused membership excludes exactly as an
    // active one does. That is the stricter reading and it is the chosen one.
    expect(nurtureExclusion(eligible({ inAnyCampaign: true }), NOW)).toBe('in_any_campaign');
  });

  it('the programme is Explorers only', () => {
    // Checked here rather than left to a WHERE clause: a caller that passes the whole leads table
    // would otherwise widen the audience from ~810 to ~23,000 with nothing failing.
    expect(nurtureExclusion(eligible({ isExplorer: false }), NOW)).toBe('not_an_explorer');
    expect(isNurtureDue(eligible({ isExplorer: false }), NOW)).toBe(false);
  });
});

describe('the 3-day cadence boundary', () => {
  it('is too soon at 2 days and due at 3', () => {
    expect(nurtureExclusion(eligible({ lastContactedAt: daysAgo(2) }), NOW)).toBe('contacted_recently');
    expect(nurtureExclusion(eligible({ lastContactedAt: daysAgo(3) }), NOW)).toBeNull();
  });

  it('is the cadence Ali asked for', () => {
    expect(NURTURE_CADENCE_DAYS).toBe(3);
  });

  it('honours a different cadence when one is passed', () => {
    const c = eligible({ lastContactedAt: daysAgo(3) });
    expect(nurtureExclusion(c, NOW, 7)).toBe('contacted_recently');
    expect(nurtureExclusion(c, NOW, 3)).toBeNull();
  });

  it('a future timestamp is not eligible early', () => {
    const future = eligible({ lastContactedAt: new Date(NOW.getTime() + 86_400_000) });
    expect(nurtureExclusion(future, NOW)).toBe('contacted_recently');
  });
});

describe('the order of the checks', () => {
  it('reports the first reason only', () => {
    const everything = eligible({
      isExplorer: false, email: null, leadStatus: 'unsubscribed', hasUnsubscribeEvent: true,
      hasRevokedEmailConsent: true, hasPaidEnrollment: true, inAnyCampaign: true,
      nurtureEmailsSent: 20, lastContactedAt: daysAgo(1),
    });
    expect(nurtureExclusion(everything, NOW)).toBe('not_an_explorer');
  });

  it('but the order changes only the LABEL, never who is excluded', () => {
    const everything = eligible({
      isSyntheticEmail: true,
      leadStatus: 'unsubscribed', hasRevokedEmailConsent: true, hasPaidEnrollment: true,
      inAnyCampaign: true, nurtureEmailsSent: 20, lastContactedAt: daysAgo(1),
    });
    expect(nurtureExclusions(everything, NOW)).toEqual([
      'synthetic',
      'unsubscribed', 'consent_revoked', 'paid', 'in_any_campaign', 'sequence_complete',
      'contacted_recently',
    ]);
    expect(isNurtureDue(everything, NOW)).toBe(false);
  });

  it('lists every reason the funnel can report', () => {
    expect([...NURTURE_EXCLUSIONS]).toEqual([
      'not_an_explorer', 'no_email', 'synthetic', 'unsubscribed', 'consent_revoked', 'paid',
      'in_any_campaign', 'sequence_complete', 'contacted_recently',
    ]);
  });
});

describe('the sequence ends, which is what bounds the programme', () => {
  it('is 20 emails, and 20 at a 3-day cadence is 60 days', () => {
    // Ali stated BOTH numbers: "exit condition 20 emails which should take about 60 days". The span
    // is derived from the count and the cadence rather than typed, so this asserts the arithmetic
    // matches the sentence. Change the cadence to 7 and this fails loudly instead of letting "about
    // 60 days" quietly become 140.
    expect(NURTURE_MAX_EMAILS).toBe(20);
    expect(NURTURE_SEQUENCE_DAYS).toBe(60);
    expect(NURTURE_MAX_EMAILS * NURTURE_CADENCE_DAYS).toBe(NURTURE_SEQUENCE_DAYS);
  });

  it('19 is still due, 20 is finished, and finished is permanent', () => {
    expect(nurtureExclusion(eligible({ nurtureEmailsSent: 19 }), NOW)).toBeNull();
    expect(nurtureExclusion(eligible({ nurtureEmailsSent: 20 }), NOW)).toBe('sequence_complete');
    // Over the limit is still finished, not an error: a replay or a miscount must not reopen it.
    expect(nurtureExclusion(eligible({ nurtureEmailsSent: 99 }), NOW)).toBe('sequence_complete');
  });

  it('finishing beats a recent contact, because finished is permanent and recency is this week', () => {
    const done = eligible({ nurtureEmailsSent: 20, lastContactedAt: daysAgo(1) });
    expect(nurtureExclusion(done, NOW)).toBe('sequence_complete');
  });

  it('honours a different limit when one is passed', () => {
    const five = eligible({ nurtureEmailsSent: 5 });
    expect(nurtureExclusion(five, NOW, NURTURE_CADENCE_DAYS, 5)).toBe('sequence_complete');
    expect(nurtureExclusion(five, NOW, NURTURE_CADENCE_DAYS, 20)).toBeNull();
  });

  it('THE POINT OF IT: the daily send settles instead of compounding', () => {
    // Without an exit, population = arrivals x days, so emails/day = arrivals x days / cadence and
    // climbs forever: at 3.63 arrivals/day that is 442/day by one year. With an exit, a person is in
    // for NURTURE_SEQUENCE_DAYS and then gone, so population settles at arrivals x 60 and the daily
    // send settles at arrivals x 20. This asserts the relationship the constants encode.
    const arrivalsPerDay = 3.63;
    const steadyPopulation = arrivalsPerDay * NURTURE_SEQUENCE_DAYS;
    const steadyPerDay = steadyPopulation / NURTURE_CADENCE_DAYS;
    expect(Math.round(steadyPerDay)).toBe(Math.round(arrivalsPerDay * NURTURE_MAX_EMAILS));
    expect(Math.round(steadyPerDay)).toBe(73);
  });
});

describe('the funnel', () => {
  const population: NurtureCandidate[] = [
    eligible({ leadId: 1 }),
    eligible({ leadId: 2, lastContactedAt: daysAgo(10) }),
    eligible({ leadId: 3, isExplorer: false }),
    eligible({ leadId: 4, email: '' }),
    eligible({ leadId: 5, leadStatus: 'unsubscribed' }),
    eligible({ leadId: 10, hasRevokedEmailConsent: true }),
    eligible({ leadId: 11, nurtureEmailsSent: 20 }),
    eligible({ leadId: 6, hasPaidEnrollment: true }),
    eligible({ leadId: 7, hasActiveSubscription: true }),
    eligible({ leadId: 8, inAnyCampaign: true }),
    eligible({ leadId: 9, lastContactedAt: daysAgo(1) }),
  ];

  it('counts each person exactly once', () => {
    expect(nurtureFunnel(population, NOW)).toEqual({
      total: 11,
      due: 2,
      excluded: {
        not_an_explorer: 1, no_email: 1, synthetic: 0, unsubscribed: 1, consent_revoked: 1,
        paid: 2, in_any_campaign: 1, sequence_complete: 1, contacted_recently: 1,
      },
    });
  });

  it('the parts sum to the whole', () => {
    // A funnel whose parts do not sum to the population is the kind of number that gets quoted in
    // a decision and is wrong. Asserted rather than trusted.
    const f = nurtureFunnel(population, NOW);
    const sum = Object.values(f.excluded).reduce((a, b) => a + b, 0);
    expect({ sum: sum + f.due, total: f.total }).toEqual({ sum: f.total, total: f.total });
  });

  it('an empty population is an empty funnel, not a crash', () => {
    expect(nurtureFunnel([], NOW)).toEqual({
      total: 0,
      due: 0,
      excluded: {
        not_an_explorer: 0, no_email: 0, synthetic: 0, unsubscribed: 0, consent_revoked: 0,
        paid: 0, in_any_campaign: 0, sequence_complete: 0, contacted_recently: 0,
      },
    });
  });
});

describe('test fixtures are not people', () => {
  // WHY THIS EXISTS. The e2e suite signs up real `free_signup` leads in PRODUCTION, so 56 of the
  // 1,321 Explorer profiles were fixtures when this was written (2026-12-02). This rule had no
  // check for them at all, and its own report counted them as contactable.

  it('excludes a fixture before any consent question is reached', () => {
    // Ordered ahead of consent on purpose: a fixture must never be recorded as an unsubscribe or a
    // revocation, because those are claims about a person's wishes and there is no person here.
    const fixture = eligible({ isSyntheticEmail: true, email: 'e2e-points-123@colaberry-test.local' });
    expect(nurtureExclusion(fixture, NOW)).toBe('synthetic');
    expect(isNurtureDue(fixture, NOW)).toBe(false);
  });

  it('agrees with the shared helper, so the rule and the roster cannot drift', () => {
    // The field is passed in, which means a caller could compute it any way it liked. These are the
    // two conventions `isSyntheticContactEmail` actually matches; if that helper changes, this
    // fails and the rule gets looked at rather than quietly disagreeing with every other roster.
    for (const address of ['e2e-points-1792589402578@colaberry-test.local', 'anything@colaberry-test.local', 'e2e-signup-1@gmail.com']) {
      expect(isSyntheticContactEmail(address)).toBe(true);
      expect(nurtureExclusion(eligible({ email: address, isSyntheticEmail: isSyntheticContactEmail(address) }), NOW)).toBe('synthetic');
    }
  });

  it('does NOT exclude a real person whose address merely looks testish', () => {
    // The false positive is the same class of harm as the bug: silently withholding a real person.
    // `testaccount@gmail.com` and `protester@example.org` are real address shapes.
    for (const address of ['testaccount@gmail.com', 'protester@example.org', 'tester@colaberry.com']) {
      expect(isSyntheticContactEmail(address)).toBe(false);
      expect(nurtureExclusion(eligible({ email: address, isSyntheticEmail: isSyntheticContactEmail(address) }), NOW)).toBeNull();
    }
  });

  it('counts fixtures in the funnel under their own reason', () => {
    const f = nurtureFunnel(
      [eligible({ leadId: 1 }), eligible({ leadId: 2, isSyntheticEmail: true }), eligible({ leadId: 3, isSyntheticEmail: true })],
      NOW,
    );
    expect({ due: f.due, synthetic: f.excluded.synthetic }).toEqual({ due: 1, synthetic: 2 });
  });
});
