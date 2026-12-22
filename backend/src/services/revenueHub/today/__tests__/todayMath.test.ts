import type { RevenueTransaction } from '../../../revenuePaymentsService';
import { cashInWindow } from '../../revenueHubMath';
import { centralMonth, centralWeeks, stepCentralDays, targetProgress, weeklyCash } from '../todayMath';

const tx = (over: Partial<RevenueTransaction>): RevenueTransaction => ({
  id: Math.random().toString(36), date: '2026-12-16T18:00:00Z', payer_name: 'P', payer_email: 'p@example.test', type: 'membership',
  plan: null, amount: 100, status: 'settled', paysimple_payment_id: null, refundable: false, counted: true, enrollment_id: null, lead_id: null, ...over,
});

// Tuesday Dec 22 2026, 10:00 Central (CST, UTC-6).
const NOW = new Date('2026-12-22T16:00:00Z');

describe('centralWeeks', () => {
  const weeks = centralWeeks(NOW, 12);
  it('twelve Monday-to-Sunday weeks, oldest first, the last containing now', () => {
    expect(weeks).toHaveLength(12);
    expect(weeks[11].start.toISOString()).toBe('2026-12-21T06:00:00.000Z'); // Mon Dec 21, Central midnight
    expect(weeks[11].end.toISOString()).toBe('2026-12-28T06:00:00.000Z');
    expect(weeks[11].label).toBe('Dec 21');
    expect(weeks[0].label).toBe('Oct 5');
    expect(NOW >= weeks[11].start && NOW < weeks[11].end).toBe(true);
  });
  it('the weeks touch end to start, with no gap or overlap', () => {
    for (let i = 1; i < 12; i += 1) expect(weeks[i].start.getTime()).toBe(weeks[i - 1].end.getTime());
  });
  it('the week holding the November DST change is 169 hours, its neighbours 168', () => {
    const h = (i: number) => (weeks[i].end.getTime() - weeks[i].start.getTime()) / 3_600_000;
    const dst = weeks.findIndex((w) => w.label === 'Oct 26'); // Nov 1 2026 is the fall-back Sunday
    expect(h(dst)).toBe(169);
    expect(h(dst + 1)).toBe(168);
    expect(weeks[dst + 1].start.toISOString()).toBe('2026-11-02T06:00:00.000Z');
    expect(weeks[dst].start.toISOString()).toBe('2026-10-26T05:00:00.000Z');
  });
  it('on a Monday at 00:00 Central the new week has begun; at 23:59 Sunday it has not', () => {
    expect(centralWeeks(new Date('2026-12-21T06:00:00Z'))[11].label).toBe('Dec 21');
    expect(centralWeeks(new Date('2026-12-21T05:59:59Z'))[11].label).toBe('Dec 14');
  });
  it('a Sunday belongs to the week that started the Monday before', () => {
    expect(centralWeeks(new Date('2026-12-27T20:00:00Z'))[11].label).toBe('Dec 21');
  });
});

describe('stepCentralDays', () => {
  it('steps across both 2026 DST days without drifting off midnight', () => {
    expect(stepCentralDays(new Date('2026-03-09T05:00:00Z'), -1).toISOString()).toBe('2026-03-08T06:00:00.000Z');
    expect(stepCentralDays(new Date('2026-03-08T06:00:00Z'), 1).toISOString()).toBe('2026-03-09T05:00:00.000Z');
    expect(stepCentralDays(new Date('2026-11-01T05:00:00Z'), 1).toISOString()).toBe('2026-11-02T06:00:00.000Z');
    expect(stepCentralDays(new Date('2026-11-02T06:00:00Z'), 0).toISOString()).toBe('2026-11-02T06:00:00.000Z');
  });
});

describe('centralMonth', () => {
  it('December from Central midnight on the 1st to Central midnight on Jan 1; today counts as a day left', () => {
    const m = centralMonth(NOW);
    expect(m).toMatchObject({ label: 'December', daysInMonth: 31, daysLeft: 10 });
    expect(m.start.toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(m.end.toISOString()).toBe('2027-01-01T06:00:00.000Z');
  });
  it('the last day has one day left; 11 pm Central on Nov 30 UTC-wise in December is still November', () => {
    expect(centralMonth(new Date('2026-12-31T23:00:00Z')).daysLeft).toBe(1);
    expect(centralMonth(new Date('2026-12-01T05:30:00Z')).label).toBe('November');
  });
  it('a month crossing the DST change still ends at the next month\'s Central midnight', () => {
    const m = centralMonth(new Date('2026-11-15T18:00:00Z'));
    expect(m.start.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(m.end.toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(centralMonth(new Date('2028-02-10T18:00:00Z')).daysInMonth).toBe(29);
  });
});

describe('weeklyCash', () => {
  const weeks = centralWeeks(NOW, 12);
  const rows = [
    tx({ date: '2026-12-21T06:00:00Z', amount: 199 }), // the first instant of the last week
    tx({ date: '2026-12-21T05:59:59Z', amount: 50 }), // the last instant of the week before
    tx({ type: 'deposit', amount: 25, status: 'available' }),
    tx({ type: 'deposit', amount: 25, status: 'applied', counted: false }),
    tx({ type: 'refund', amount: -40, status: 'succeeded', counted: false }),
    tx({ type: 'refund', amount: -99, status: 'pending', counted: false }),
    tx({ date: null, amount: 1000 }),
    tx({ date: '2026-09-01T12:00:00Z', amount: 1000 }), // before the 12 weeks
  ];
  const out = weeklyCash(rows, weeks);
  it('splits memberships, counted deposits and succeeded refunds, start in and end out', () => {
    expect(out[11]).toMatchObject({ label: 'Dec 21', membershipsCents: 19900, depositsCents: 0, refundsCents: 0 });
    expect(out[10]).toMatchObject({ label: 'Dec 14', membershipsCents: 5000, depositsCents: 2500, refundsCents: 4000 });
  });
  it('matches RV2.1\'s cash rule week by week', () => {
    out.forEach((w, i) => {
      const c = cashInWindow(rows, weeks[i]);
      expect(w.membershipsCents + w.depositsCents).toBe(c.collected);
      expect(w.membershipsCents + w.depositsCents - w.refundsCents).toBe(c.net);
    });
  });
  it('no rows: twelve weeks of zeros, not an empty chart', () => {
    expect(weeklyCash([], weeks).every((w) => w.membershipsCents === 0 && w.depositsCents === 0 && w.refundsCents === 0)).toBe(true);
  });
  it('the same rows twice give the same weeks', () => expect(weeklyCash(rows, weeks)).toEqual(out));
});

describe('targetProgress', () => {
  it('no target: unset', () => expect(targetProgress(500_000, null, 10)).toEqual({ state: 'unset' }));
  it('just under: short by one cent, per day rounds up', () => {
    expect(targetProgress(5_999_999, 60_000, 10)).toEqual({ state: 'short', targetCents: 6_000_000, netCents: 5_999_999, gapCents: 1, perDayCents: 1 });
    expect(targetProgress(0, 1, 3)).toMatchObject({ gapCents: 100, perDayCents: 34 });
  });
  it('exactly at the target is met, and over it too', () => {
    expect(targetProgress(6_000_000, 60_000, 10).state).toBe('met');
    expect(targetProgress(6_000_001, 60_000, 10).state).toBe('met');
  });
  it('a zero target is met at once; negative net is still short', () => {
    expect(targetProgress(0, 0, 5).state).toBe('met');
    expect(targetProgress(-5000, 100, 5)).toMatchObject({ state: 'short', gapCents: 15000, perDayCents: 3000 });
  });
});
