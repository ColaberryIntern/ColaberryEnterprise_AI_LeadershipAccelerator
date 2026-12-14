/**
 * A monthly member who has been offered the discounted annual year must not be
 * asked for $199 while the offer is open (2026-12-10: one member got two "$199
 * is due" emails after accepting a $695 annual offer). The gate must also stay
 * narrow: anyone without an open offer is mailed exactly as before.
 */

import {
  selectRenewalReminders,
  openAnnualOfferEnrollments,
  ANNUAL_OFFER_WINDOW_DAYS,
  type RenewalSubscriptionRow,
  type PendingAnnualOfferRow,
} from '../renewalReminderSelection';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-10T15:00:00.000Z');

let seq = 0;
function sub(over: Partial<RenewalSubscriptionRow> = {}): RenewalSubscriptionRow {
  seq += 1;
  return {
    id: `sub-${seq}`,
    enrollment_id: `enr-${seq}`,
    plan: 'monthly',
    status: 'active',
    amount_cents: 19900,
    current_period_end: new Date(NOW + 2 * DAY),
    email: `student${seq}@example.com`,
    full_name: 'Test Student',
    ...over,
  };
}

function offer(enrollmentId: string, ageDays: number, id = `offer-${enrollmentId}`): PendingAnnualOfferRow {
  return { id, enrollment_id: enrollmentId, created_at: new Date(NOW - ageDays * DAY) };
}

const reasonFor = (result: ReturnType<typeof selectRenewalReminders>, id: string) =>
  result.skipped.find((s) => s.subscription_id === id)?.reason;

describe('openAnnualOfferEnrollments', () => {
  test('an offer made 8 days ago is open', () => {
    const open = openAnnualOfferEnrollments([offer('e1', 8)], NOW);
    expect(open.get('e1')?.id).toBe('offer-e1');
  });

  test('exactly 30 days old still counts; one hour past 30 days does not', () => {
    expect(openAnnualOfferEnrollments([offer('e1', ANNUAL_OFFER_WINDOW_DAYS)], NOW).has('e1')).toBe(true);
    expect(openAnnualOfferEnrollments([offer('e1', ANNUAL_OFFER_WINDOW_DAYS + 1 / 24)], NOW).has('e1')).toBe(false);
  });

  test('31 days old has lapsed, so reminders resume on their own', () => {
    expect(openAnnualOfferEnrollments([offer('e1', 31)], NOW).size).toBe(0);
  });

  test('a missing, unparseable or future date never opens an offer', () => {
    const open = openAnnualOfferEnrollments([
      { id: 'a', enrollment_id: 'e1', created_at: null },
      { id: 'b', enrollment_id: 'e2', created_at: 'not a date' },
      { id: 'c', enrollment_id: 'e3', created_at: new Date(NOW + DAY) },
    ], NOW);
    expect(open.size).toBe(0);
  });

  test('with several offers on one enrollment the newest is reported', () => {
    const open = openAnnualOfferEnrollments([offer('e1', 20, 'old'), offer('e1', 3, 'new')], NOW);
    expect(open.get('e1')?.id).toBe('new');
  });
});

describe('selectRenewalReminders with an open annual offer', () => {
  test('a monthly member with an open offer is skipped as annual_offer_open, not mailed', () => {
    const row = sub();
    const result = selectRenewalReminders([row], NOW, {
      annualOffers: openAnnualOfferEnrollments([offer(row.enrollment_id, 8)], NOW),
    });
    expect(result.due).toHaveLength(0);
    expect(reasonFor(result, row.id)).toBe('annual_offer_open');
    expect(result.skipped[0].detail).toContain(`offer-${row.enrollment_id}`);
  });

  test('the same member is mailed when there is no offer (control)', () => {
    const row = sub();
    const result = selectRenewalReminders([row], NOW, { annualOffers: new Map() });
    expect(result.due.map((d) => d.subscription_id)).toEqual([row.id]);
  });

  test('lapse follow-ups are suppressed too (the Dec 10 email was one)', () => {
    const row = sub({ current_period_end: new Date(NOW - 1 * DAY) });
    const without = selectRenewalReminders([row], NOW);
    expect(without.due.map((d) => d.kind)).toEqual(['after_lapse_1d']);
    const withOffer = selectRenewalReminders([row], NOW, {
      annualOffers: openAnnualOfferEnrollments([offer(row.enrollment_id, 8)], NOW),
    });
    expect(withOffer.due).toHaveLength(0);
    expect(reasonFor(withOffer, row.id)).toBe('annual_offer_open');
  });

  test('a lapsed offer (31 days) no longer suppresses the reminder', () => {
    const row = sub();
    const result = selectRenewalReminders([row], NOW, {
      annualOffers: openAnnualOfferEnrollments([offer(row.enrollment_id, 31)], NOW),
    });
    expect(result.due.map((d) => d.subscription_id)).toEqual([row.id]);
  });

  test('an annual member is never skipped by this gate', () => {
    const row = sub({ plan: 'annual', amount_cents: 178800 });
    const result = selectRenewalReminders([row], NOW, {
      annualOffers: openAnnualOfferEnrollments([offer(row.enrollment_id, 8)], NOW),
    });
    expect(reasonFor(result, row.id)).not.toBe('annual_offer_open');
    expect(result.due.map((d) => d.subscription_id)).toEqual([row.id]);
  });

  test("one member's offer does not silence anyone else", () => {
    const offered = sub();
    const other = sub();
    const result = selectRenewalReminders([offered, other], NOW, {
      annualOffers: openAnnualOfferEnrollments([offer(offered.enrollment_id, 8)], NOW),
    });
    expect(result.due.map((d) => d.subscription_id)).toEqual([other.id]);
    expect(reasonFor(result, offered.id)).toBe('annual_offer_open');
  });

  test('with no annualOffers option the behavior is exactly as before', () => {
    const rows = [sub(), sub({ current_period_end: new Date(NOW - 1 * DAY) }), sub({ status: 'pending' })];
    const before = selectRenewalReminders(rows, NOW);
    const withEmpty = selectRenewalReminders(rows, NOW, { annualOffers: new Map() });
    expect(withEmpty).toEqual(before);
    expect(before.skipped.some((s) => s.reason === 'annual_offer_open')).toBe(false);
  });
});
