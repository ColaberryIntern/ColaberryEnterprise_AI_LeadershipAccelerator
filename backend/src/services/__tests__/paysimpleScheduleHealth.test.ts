import {
  classifySchedules,
  suspendable,
  monthlyTotals,
  isFailedStatus,
  isReturnedStatus,
  DEFAULT_THRESHOLDS,
  SchedulePayment,
} from '../paysimpleScheduleHealth';

/**
 * The window these tests use: the six complete months to 30 November 2026, graded as if
 * "now" were 7 December 2026 - the same shape as the real C10.10 measurement.
 */
const WINDOW_START = new Date('2026-06-01T00:00:00Z');
const WINDOW_END = new Date('2026-11-30T23:59:59Z');
const NOW = Date.parse('2026-12-07T12:00:00Z');

function opts(over: Partial<Parameters<typeof classifySchedules>[1]> = {}) {
  return { windowStart: WINDOW_START, windowEnd: WINDOW_END, nowMs: NOW, ...over };
}

/** A charge on `scheduleId` at `date`. Defaults to a $250 legacy DA price point. */
function charge(
  scheduleId: string | null,
  status: string,
  date: string,
  amount = 250,
): SchedulePayment {
  return { scheduleId, status, amount, paymentDate: date };
}

/** Six monthly charges on the 5th, June through November, all the same status. */
function sixMonths(scheduleId: string, status: string, amount = 250): SchedulePayment[] {
  return ['06', '07', '08', '09', '10', '11'].map((m) =>
    charge(scheduleId, status, `2026-${m}-05T09:00:00Z`, amount));
}

describe('status sets', () => {
  it('reads a failure whatever the casing or spacing', () => {
    expect(isFailedStatus('Failed')).toBe(true);
    expect(isFailedStatus('  DECLINED ')).toBe(true);
    expect(isFailedStatus('Returned')).toBe(true);
    expect(isFailedStatus('Chargeback')).toBe(true);
  });

  it('does not call a settled or pending charge a failure', () => {
    expect(isFailedStatus('Settled')).toBe(false);
    expect(isFailedStatus('Pending')).toBe(false);
    expect(isFailedStatus(null)).toBe(false);
    expect(isFailedStatus(undefined)).toBe(false);
  });

  it('separates money-came-back from money-never-arrived', () => {
    expect(isReturnedStatus('Refunded')).toBe(true);
    expect(isReturnedStatus('Voided')).toBe(true);
    expect(isReturnedStatus('Reversed')).toBe(true);
    // A failure is not a return: nothing ever moved.
    expect(isReturnedStatus('Failed')).toBe(false);
  });

  it('reads ReverseNSF as the bounce it is', () => {
    // The status this set was missing, and by far the largest: 191 charges worth $55,290
    // on the 2026-12-08 read, a third as many as every other failure combined. A bank
    // draft reversed for insufficient funds is a failure. While it sat unrecognized it
    // counted as a pending charge and BLOCKED the zombie verdict, which is why 9 of the
    // 23 spared schedules were spared.
    expect(isFailedStatus('ReverseNSF')).toBe(true);
    expect(isFailedStatus('reversensf')).toBe(true);
    expect(isFailedStatus(' REVERSENSF ')).toBe(true);
    // And it is not a return: the money never arrived, so there was nothing to send back.
    expect(isReturnedStatus('ReverseNSF')).toBe(false);
  });

  it('reads RefundSettled as money that moved and came back', () => {
    // 22 charges, $5,983, on the same read. A settled refund is the definition of this
    // set, and it still blocks a zombie verdict: a refund means a live relationship.
    expect(isReturnedStatus('RefundSettled')).toBe(true);
    expect(isReturnedStatus('refundsettled')).toBe(true);
    expect(isFailedStatus('RefundSettled')).toBe(false);
  });

  it('still refuses to guess at a status it has never seen', () => {
    // The point of adding two statuses is NOT that unknown statuses are now safe to
    // assume about. Anything new must keep landing in otherCount and keep blocking, so
    // the next status PaySimple invents costs a month of failed retries rather than
    // somebody's membership.
    expect(isFailedStatus('SomethingPaySimpleAddsIn2027')).toBe(false);
    expect(isReturnedStatus('SomethingPaySimpleAddsIn2027')).toBe(false);
    expect(isFailedStatus('Pending')).toBe(false);
    expect(isFailedStatus('InProcess')).toBe(false);
  });

  it('grades a schedule that only ever reported ReverseNSF as a zombie', () => {
    // Four real schedules looked like this: a $250 or $149 draft bouncing every month for
    // thirteen or fourteen months with nothing collected in between. Before ReverseNSF
    // was read as a failure, every one of them was reported as inconclusive.
    const res = classifySchedules(sixMonths('bouncer', 'ReverseNSF'), opts());
    const only = res.schedules[0];
    expect(only.failedCount).toBe(6);
    expect(only.otherCount).toBe(0);
    expect(only.collectedCount).toBe(0);
    expect(only.verdict).toBe('zombie');
    expect(only.blockedBy).toEqual([]);
    expect(suspendable(res.schedules).map((s) => s.scheduleId)).toEqual(['bouncer']);
  });

  it('leaves a schedule that collected before ReverseNSF took over for a human', () => {
    // The other three still-active schedules looked like this: real payments, then a run
    // of bounces. Rule 1 holds, so the pass that suspends the dead ones never touches a
    // customer who has actually paid us - that is a retention question, not billing.
    const payments = [
      charge('paid-then-bounced', 'Settled', '2026-06-05T09:00:00Z'),
      charge('paid-then-bounced', 'Settled', '2026-07-05T09:00:00Z'),
      ...['08', '09', '10', '11'].map((m) =>
        charge('paid-then-bounced', 'ReverseNSF', `2026-${m}-05T09:00:00Z`)),
    ];
    const res = classifySchedules(payments, opts());
    const only = res.schedules[0];
    expect(only.collectedCount).toBe(2);
    expect(only.failedCount).toBe(4);
    expect(only.verdict).toBe('intermittent');
    expect(suspendable(res.schedules)).toEqual([]);
  });
});

describe('classifySchedules grades the three groups', () => {
  it('calls a schedule that always collects healthy, and never suspendable', () => {
    const { schedules } = classifySchedules(sixMonths('1001', 'Settled'), opts());
    expect(schedules).toHaveLength(1);
    expect(schedules[0].verdict).toBe('healthy');
    expect(schedules[0].collectedCount).toBe(6);
    expect(schedules[0].collectedDollars).toBe(1500);
    expect(schedules[0].failedCount).toBe(0);
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('calls a schedule that sometimes collects intermittent, and never suspendable', () => {
    const payments = [
      ...['06', '08', '10'].map((m) => charge('1002', 'Settled', `2026-${m}-05T09:00:00Z`)),
      ...['07', '09', '11'].map((m) => charge('1002', 'Failed', `2026-${m}-05T09:00:00Z`)),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].verdict).toBe('intermittent');
    expect(schedules[0].collectedDollars).toBe(750);
    expect(schedules[0].failedDollars).toBe(750);
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('calls a schedule that collects nothing and keeps failing a zombie', () => {
    const { schedules } = classifySchedules(sixMonths('1003', 'Failed'), opts());
    expect(schedules[0].verdict).toBe('zombie');
    expect(schedules[0].blockedBy).toEqual([]);
    expect(schedules[0].collectedCount).toBe(0);
    expect(schedules[0].failedCount).toBe(6);
    expect(schedules[0].failedDollars).toBe(1500);
    expect(schedules[0].lastCollectedAt).toBeNull();
    expect(suspendable(schedules).map((s) => s.scheduleId)).toEqual(['1003']);
  });

  it('reports all three groups from one sweep, zombies isolated', () => {
    const payments = [
      ...sixMonths('1001', 'Settled'),
      ...sixMonths('1003', 'Failed'),
      ...sixMonths('1004', 'Failed'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules).toHaveLength(3);
    expect(suspendable(schedules).map((s) => s.scheduleId)).toEqual(['1003', '1004']);
  });
});

describe('a schedule is only suspendable when every test passes', () => {
  it('refuses one that collected even a single cent', () => {
    const payments = [
      ...sixMonths('2001', 'Failed'),
      charge('2001', 'Settled', '2026-09-05T09:00:00Z', 0.01),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].verdict).toBe('intermittent');
    expect(schedules[0].blockedBy[0]).toContain('collected 1 charge');
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('refuses one with too few failures to be sure', () => {
    const payments = [
      charge('2002', 'Failed', '2026-10-05T09:00:00Z'),
      charge('2002', 'Failed', '2026-11-05T09:00:00Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].verdict).toBe('inconclusive');
    expect(schedules[0].blockedBy.join(' ')).toContain('only 2 failure(s), needs 3');
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('accepts exactly the minimum number of failures (boundary)', () => {
    const payments = ['09', '10', '11'].map((m) =>
      charge('2003', 'Failed', `2026-${m}-05T09:00:00Z`));
    // Activity starts 2026-09-05, which is 93 days before NOW - younger than the
    // 120-day floor, so the age test must still block it.
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].failedCount).toBe(3);
    expect(schedules[0].blockedBy.join(' ')).not.toContain('failure(s), needs');
    expect(schedules[0].blockedBy.join(' ')).toContain('days ago, needs 120');

    // Same three failures on a schedule old enough: now it is a zombie.
    const older = classifySchedules(
      [charge('2003', 'Failed', '2026-06-05T09:00:00Z'), ...payments],
      opts(),
    );
    expect(older.schedules[0].verdict).toBe('zombie');
  });

  it('refuses a schedule that is too young, however hard it is failing', () => {
    const payments = ['10', '11'].map((m) => [
      charge('2004', 'Failed', `2026-${m}-05T09:00:00Z`),
      charge('2004', 'Failed', `2026-${m}-20T09:00:00Z`),
    ]).flat();
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].failedCount).toBe(4);
    expect(schedules[0].verdict).toBe('inconclusive');
    expect(schedules[0].blockedBy.join(' ')).toContain('needs 120');
  });

  it('refuses a schedule that already stopped being charged', () => {
    // Four failures, old enough, but nothing since June: there is nothing left to stop.
    const payments = ['06'].map(() => [
      charge('2005', 'Failed', '2026-06-05T09:00:00Z'),
      charge('2005', 'Failed', '2026-06-12T09:00:00Z'),
      charge('2005', 'Failed', '2026-06-19T09:00:00Z'),
      charge('2005', 'Failed', '2026-06-26T09:00:00Z'),
    ]).flat();
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].verdict).toBe('inconclusive');
    expect(schedules[0].blockedBy.join(' ')).toContain('already stopped');
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('refuses a schedule whose money moved and came back', () => {
    const payments = [
      ...sixMonths('2006', 'Failed'),
      charge('2006', 'Refunded', '2026-07-15T09:00:00Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].returnedCount).toBe(1);
    expect(schedules[0].blockedBy.join(' ')).toContain('money moved');
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('refuses a schedule with a charge still in flight', () => {
    const payments = [
      ...sixMonths('2007', 'Failed'),
      charge('2007', 'Pending', '2026-11-28T09:00:00Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].otherCount).toBe(1);
    expect(schedules[0].blockedBy.join(' ')).toContain('pending or in an unrecognized status');
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('refuses a schedule carrying a status it does not recognize', () => {
    // Fail safe: a status PaySimple adds later must not silently become a zombie.
    const payments = [
      ...sixMonths('2008', 'Failed'),
      charge('2008', 'SomeNewStatusPaySimpleInvented', '2026-11-28T09:00:00Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(suspendable(schedules)).toHaveLength(0);
  });

  it('names every reason a schedule was spared, not just the first', () => {
    const payments = [
      charge('2009', 'Settled', '2026-11-05T09:00:00Z'),
      charge('2009', 'Failed', '2026-11-12T09:00:00Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].blockedBy.length).toBeGreaterThanOrEqual(3);
    const joined = schedules[0].blockedBy.join(' | ');
    expect(joined).toContain('collected');
    expect(joined).toContain('failure(s), needs');
    expect(joined).toContain('needs 120');
  });
});

describe('charges that cannot be graded', () => {
  it('ignores one-off charges, which have no schedule to suspend', () => {
    const payments = [
      charge(null, 'Failed', '2026-07-05T09:00:00Z'),
      charge(null, 'Settled', '2026-08-05T09:00:00Z'),
    ];
    const res = classifySchedules(payments, opts());
    expect(res.schedules).toHaveLength(0);
    expect(res.ignoredOneOffs).toBe(2);
  });

  it('counts an undated charge instead of guessing where it falls', () => {
    const payments = [
      ...sixMonths('3001', 'Failed'),
      { scheduleId: '3001', status: 'Settled', amount: 250, paymentDate: null },
      { scheduleId: '3001', status: 'Settled', amount: 250, paymentDate: 'not a date' },
    ];
    const res = classifySchedules(payments, opts());
    expect(res.undatedCharges).toBe(2);
    // The undated collections are excluded, so the verdict rests only on dated charges.
    expect(res.schedules[0].collectedCount).toBe(0);
  });

  it('excludes charges outside the window', () => {
    const payments = [
      ...sixMonths('3002', 'Failed'),
      charge('3002', 'Settled', '2026-05-05T09:00:00Z'),  // before the window
      charge('3002', 'Settled', '2026-12-05T09:00:00Z'),  // after the window
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].collectedCount).toBe(0);
    expect(schedules[0].failedCount).toBe(6);
    expect(schedules[0].verdict).toBe('zombie');
  });

  it('counts a charge exactly on each window edge', () => {
    const payments = [
      charge('3003', 'Settled', '2026-06-01T00:00:00Z'),
      charge('3003', 'Settled', '2026-11-30T23:59:59Z'),
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].collectedCount).toBe(2);
  });

  it('treats a non-numeric amount as zero rather than poisoning the total', () => {
    const payments = [
      ...sixMonths('3004', 'Failed'),
      { scheduleId: '3004', status: 'Failed', amount: NaN, paymentDate: '2026-10-20T09:00:00Z' },
    ];
    const { schedules } = classifySchedules(payments, opts());
    expect(schedules[0].failedCount).toBe(7);
    expect(schedules[0].failedDollars).toBe(1500);
  });

  it('returns nothing at all for an empty sweep', () => {
    const res = classifySchedules([], opts());
    expect(res.schedules).toEqual([]);
    expect(res.undatedCharges).toBe(0);
    expect(suspendable(res.schedules)).toEqual([]);
  });
});

describe('the same sweep always produces the same answer', () => {
  it('orders schedules by id regardless of the order charges arrive', () => {
    const payments = [
      ...sixMonths('9002', 'Failed'),
      ...sixMonths('1001', 'Settled'),
      ...sixMonths('5003', 'Failed'),
    ];
    const forward = classifySchedules(payments, opts());
    const reversed = classifySchedules([...payments].reverse(), opts());
    expect(forward.schedules.map((s) => s.scheduleId)).toEqual(['1001', '5003', '9002']);
    expect(reversed).toEqual(forward);
  });

  it('is unchanged by being run twice on the same input', () => {
    const payments = [...sixMonths('1003', 'Failed'), ...sixMonths('1001', 'Settled')];
    const first = classifySchedules(payments, opts());
    const second = classifySchedules(payments, opts());
    expect(second).toEqual(first);
    expect(suspendable(second.schedules)).toEqual(suspendable(first.schedules));
  });

  it('keeps the documented default thresholds', () => {
    // These three numbers decide whether a real customer stops being billed. A change
    // here is a decision, not a tidy-up, so it has to break this test first.
    expect(DEFAULT_THRESHOLDS).toEqual({ minFailures: 3, minAgeDays: 120, recentDays: 45 });
  });
});

describe('monthlyTotals, the cash figure the cost panel carries', () => {
  const window = { windowStart: WINDOW_START, windowEnd: WINDOW_END };

  it('splits collected from failed dollars month by month', () => {
    const payments = [
      charge('1001', 'Settled', '2026-06-05T09:00:00Z', 250),
      charge('1002', 'Settled', '2026-06-20T09:00:00Z', 149),
      charge('1003', 'Failed', '2026-06-25T09:00:00Z', 250),
      charge('1001', 'Settled', '2026-07-05T09:00:00Z', 250),
    ];
    const rows = monthlyTotals(payments, window);
    expect(rows).toEqual([
      { month: '2026-06', collectedDollars: 399, collectedCount: 2, failedDollars: 250, failedCount: 1 },
      { month: '2026-07', collectedDollars: 250, collectedCount: 1, failedDollars: 0, failedCount: 0 },
    ]);
  });

  it('counts a one-off charge, which is still cash the book produced', () => {
    const rows = monthlyTotals([charge(null, 'Settled', '2026-08-05T09:00:00Z', 894)], window);
    expect(rows).toEqual([
      { month: '2026-08', collectedDollars: 894, collectedCount: 1, failedDollars: 0, failedCount: 0 },
    ]);
  });

  it('omits a month with no activity rather than reporting a zero', () => {
    // A zero would read as "we looked and nothing came in", which is a different claim
    // from "this month is not in the data".
    const payments = [
      charge('1001', 'Settled', '2026-06-05T09:00:00Z'),
      charge('1001', 'Settled', '2026-11-05T09:00:00Z'),
    ];
    expect(monthlyTotals(payments, window).map((r) => r.month)).toEqual(['2026-06', '2026-11']);
  });

  it('ignores refunds and pending charges in the cash line', () => {
    const payments = [
      charge('1001', 'Settled', '2026-06-05T09:00:00Z', 250),
      charge('1001', 'Refunded', '2026-06-06T09:00:00Z', 250),
      charge('1001', 'Pending', '2026-06-07T09:00:00Z', 250),
    ];
    const rows = monthlyTotals(payments, window);
    expect(rows[0].collectedDollars).toBe(250);
    expect(rows[0].failedDollars).toBe(0);
  });

  it('is stable in month order and repeatable', () => {
    const payments = [
      charge('1001', 'Settled', '2026-11-05T09:00:00Z'),
      charge('1001', 'Settled', '2026-06-05T09:00:00Z'),
      charge('1001', 'Settled', '2026-09-05T09:00:00Z'),
    ];
    const rows = monthlyTotals(payments, window);
    expect(rows.map((r) => r.month)).toEqual(['2026-06', '2026-09', '2026-11']);
    expect(monthlyTotals([...payments].reverse(), window)).toEqual(rows);
  });

  it('rounds to cents instead of carrying float noise', () => {
    const payments = [
      charge('1001', 'Settled', '2026-06-05T09:00:00Z', 0.1),
      charge('1001', 'Settled', '2026-06-06T09:00:00Z', 0.2),
    ];
    expect(monthlyTotals(payments, window)[0].collectedDollars).toBe(0.3);
  });
});
