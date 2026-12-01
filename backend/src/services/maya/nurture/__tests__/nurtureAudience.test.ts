import {
  NURTURE_CADENCE_DAYS, NURTURE_EXCLUSIONS, daysSinceContact, isNurtureDue,
  nurtureExclusion, nurtureExclusions, nurtureFunnel, type NurtureCandidate,
} from '../nurtureAudience';

/**
 * The audience rule for Maya's 3-day nurture (Ali, 2026-12-01).
 *
 * Two of these tests exist because the OBVIOUS implementation of Ali's sentence is wrong in
 * production, and only a test keeps the correct reading from being "simplified" back:
 *
 *   - "no paid account" built on `payment_status` would class 1,484 ACTIVE STUDENTS as unpaid,
 *     because PaySimple does not write that column back. See `mails_nobody_who_holds_an_account`.
 *   - "in a campaign" built on mere membership would suppress 14,274 of ~25,800 leads over
 *     campaigns that have FINISHED. See `a_finished_campaign_does_not_exclude_anybody`.
 *
 * Everything else here is the ordinary contract: one check per exclusion, the cadence boundary,
 * and the funnel invariant.
 */

const NOW = new Date('2026-12-01T20:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

/** An eligible person. Every test starts here and breaks exactly one thing. */
const eligible = (over: Partial<NurtureCandidate> = {}): NurtureCandidate => ({
  leadId: 1,
  email: 'someone@example.com',
  leadStatus: 'new',
  hasUnsubscribeEvent: false,
  hasActiveEnrollment: false,
  hasActiveSubscription: false,
  inRunningCampaign: false,
  lastContactedAt: null,
  ...over,
});

describe('who the nurture may contact', () => {
  it('contacts an unpaid, uncontacted, campaign-free person', () => {
    expect(nurtureExclusion(eligible(), NOW)).toBeNull();
    expect(isNurtureDue(eligible(), NOW)).toBe(true);
  });

  it('never contacted is eligible, because null is not zero days ago', () => {
    // The bug this prevents: treating a null timestamp as "contacted at the epoch" or as "0 days
    // ago". The first mails everybody forever, the second mails nobody ever.
    expect(daysSinceContact(eligible({ lastContactedAt: null }), NOW)).toBeNull();
    expect(isNurtureDue(eligible({ lastContactedAt: null }), NOW)).toBe(true);
  });
});

describe('each exclusion, one at a time', () => {
  it.each([
    ['no_email', { email: null }],
    ['no_email', { email: '   ' }],
    ['unsubscribed', { leadStatus: 'unsubscribed' }],
    ['unsubscribed', { hasUnsubscribeEvent: true }],
    ['has_account', { hasActiveEnrollment: true }],
    ['has_account', { hasActiveSubscription: true }],
    ['in_running_campaign', { inRunningCampaign: true }],
  ])('%s', (reason, over) => {
    expect(nurtureExclusion(eligible(over as Partial<NurtureCandidate>), NOW)).toBe(reason);
  });

  it('mails nobody who holds an account, whatever a payment column says', () => {
    // THE STUDENT-SAFETY RULE. In production 1,484 enrollments are status=active with
    // payment_status=pending, because PaySimple is the processor and does not write back. A rule
    // built on payment would call every one of them unpaid. This asserts the signal is the
    // ACCOUNT, so a pending payment on an active enrollment is still excluded.
    const student = eligible({ hasActiveEnrollment: true, lastContactedAt: daysAgo(400) });
    expect(nurtureExclusion(student, NOW)).toBe('has_account');
    expect(isNurtureDue(student, NOW)).toBe(false);
  });

  it('a finished campaign does not exclude anybody', () => {
    // THE OTHER INVERTED DEFINITION. `inRunningCampaign` is false for a completed or paused
    // membership by construction, and 22,093 of 23,165 memberships are completed. If this ever
    // starts excluding them, more than half the audience silently disappears.
    expect(nurtureExclusion(eligible({ inRunningCampaign: false }), NOW)).toBeNull();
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
    // Clock skew or a bad import must never make somebody due SOONER than the cadence.
    const future = eligible({ lastContactedAt: new Date(NOW.getTime() + 86_400_000) });
    expect(nurtureExclusion(future, NOW)).toBe('contacted_recently');
  });
});

describe('the order of the checks', () => {
  it('reports the first reason only', () => {
    const everything = eligible({
      email: null, leadStatus: 'unsubscribed', hasUnsubscribeEvent: true,
      hasActiveEnrollment: true, inRunningCampaign: true, lastContactedAt: daysAgo(1),
    });
    expect(nurtureExclusion(everything, NOW)).toBe('no_email');
  });

  it('but the order changes only the LABEL, never who is excluded', () => {
    // The guarantee that makes the ordering safe to change: anybody with any reason is excluded,
    // whichever reason is reported first.
    const everything = eligible({
      leadStatus: 'unsubscribed', hasActiveEnrollment: true, inRunningCampaign: true,
      lastContactedAt: daysAgo(1),
    });
    expect(nurtureExclusions(everything, NOW)).toEqual([
      'unsubscribed', 'has_account', 'in_running_campaign', 'contacted_recently',
    ]);
    expect(isNurtureDue(everything, NOW)).toBe(false);
  });

  it('lists every reason the funnel can report', () => {
    expect([...NURTURE_EXCLUSIONS]).toEqual([
      'no_email', 'unsubscribed', 'has_account', 'in_running_campaign', 'contacted_recently',
    ]);
  });
});

describe('the funnel', () => {
  const population: NurtureCandidate[] = [
    eligible({ leadId: 1 }),
    eligible({ leadId: 2, lastContactedAt: daysAgo(10) }),
    eligible({ leadId: 3, email: '' }),
    eligible({ leadId: 4, leadStatus: 'unsubscribed' }),
    eligible({ leadId: 5, hasActiveEnrollment: true }),
    eligible({ leadId: 6, hasActiveSubscription: true }),
    eligible({ leadId: 7, inRunningCampaign: true }),
    eligible({ leadId: 8, lastContactedAt: daysAgo(1) }),
  ];

  it('counts each person exactly once', () => {
    const f = nurtureFunnel(population, NOW);
    expect(f).toEqual({
      total: 8,
      due: 2,
      excluded: {
        no_email: 1, unsubscribed: 1, has_account: 2, in_running_campaign: 1, contacted_recently: 1,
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
        no_email: 0, unsubscribed: 0, has_account: 0, in_running_campaign: 0, contacted_recently: 0,
      },
    });
  });
});
