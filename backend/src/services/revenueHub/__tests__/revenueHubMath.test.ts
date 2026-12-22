import { cashInWindow, centralWindow, enterpriseCounts, visitorsForBrand, type Window } from '../revenueHubMath';
import type { RevenueTransaction } from '../../revenuePaymentsService';

const tx = (over: Partial<RevenueTransaction>): RevenueTransaction => ({
  id: 'x', date: '2026-11-10T15:00:00.000Z', payer_name: 'P', payer_email: 'p@example.test', type: 'membership', plan: null,
  amount: 100, status: 'active', paysimple_payment_id: null, refundable: false, counted: true, enrollment_id: null, lead_id: null, ...over,
});

describe('centralWindow: the last 30 Central calendar days, today included', () => {
  it('reaches back across the November DST change (window starts on CDT, ends on CST)', () => {
    const w = centralWindow(new Date('2026-11-15T18:00:00Z')); // noon CST, Nov 15
    expect(w.start.toISOString()).toBe('2026-10-17T05:00:00.000Z'); // Oct 17 00:00 CDT
    expect(w.end.toISOString()).toBe('2026-11-16T06:00:00.000Z'); // Nov 16 00:00 CST
  });

  it('reaches back across the March DST change (window starts on CST, ends on CDT)', () => {
    const w = centralWindow(new Date('2026-03-20T17:00:00Z')); // noon CDT, Mar 20
    expect(w.start.toISOString()).toBe('2026-02-19T06:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-03-21T05:00:00.000Z');
  });

  it('uses the Central date at a month boundary, not the UTC one', () => {
    // 23:30 CST on Nov 30 is already Dec 1 in UTC; the window still ends at the end of Nov 30 Central.
    const w = centralWindow(new Date('2026-12-01T05:30:00Z'));
    expect(w.start.toISOString()).toBe('2026-11-01T05:00:00.000Z'); // Nov 1 00:00 CDT (DST ends at 02:00)
    expect(w.end.toISOString()).toBe('2026-12-01T06:00:00.000Z');
  });

  it('gives the same window at any time of the same Central day', () => {
    const a = centralWindow(new Date('2026-11-15T06:00:01Z'));
    const b = centralWindow(new Date('2026-11-16T05:59:59Z'));
    expect(a).toEqual(b);
  });

  it('a one-day window is exactly today', () => {
    const w = centralWindow(new Date('2026-11-15T18:00:00Z'), 1);
    expect([w.start.toISOString(), w.end.toISOString()]).toEqual(['2026-11-15T06:00:00.000Z', '2026-11-16T06:00:00.000Z']);
  });
});

describe('cashInWindow: the all-time summary rules, inside a window', () => {
  const w: Window = { start: new Date('2026-11-01T05:00:00Z'), end: new Date('2026-12-01T06:00:00Z') };

  it('collected counts counted rows; net takes off succeeded refunds; in integer cents', () => {
    const rows = [
      tx({ amount: 99.99 }),
      tx({ type: 'deposit', amount: 500, status: 'available', counted: true }),
      tx({ type: 'deposit', amount: 500, status: 'applied', counted: false }),
      tx({ type: 'refund', amount: -40.5, status: 'succeeded', counted: false }),
      tx({ type: 'refund', amount: -10, status: 'failed', counted: false }),
    ];
    expect(cashInWindow(rows, w)).toEqual({ collected: 59999, net: 59999 - 4050 });
  });

  it('takes the refund magnitude whichever sign it is stored with', () => {
    expect(cashInWindow([tx({ type: 'refund', amount: 25, status: 'succeeded', counted: false })], w)).toEqual({ collected: 0, net: -2500 });
  });

  it('includes the start instant, excludes the end instant, and leaves out undated or unparseable rows', () => {
    const rows = [
      tx({ amount: 1, date: w.start.toISOString() }),
      tx({ amount: 2, date: w.end.toISOString() }),
      tx({ amount: 4, date: '2026-10-31T23:59:59Z' }),
      tx({ amount: 8, date: null }),
      tx({ amount: 16, date: 'not a date' }),
    ];
    expect(cashInWindow(rows, w).collected).toBe(100);
  });

  it('is zero for no rows', () => {
    expect(cashInWindow([], w)).toEqual({ collected: 0, net: 0 });
  });
});

describe('enterpriseCounts: by the Enterprise screen\'s stage rule', () => {
  it('signed is Signed; in flight is anything neither Signed nor Lost', () => {
    const d = new Date();
    expect(enterpriseCounts([
      {}, // Form
      { understanding_id: 'u' }, // Interviewed
      { proposal_sent_at: d }, // Proposal sent
      { signed_at: d },
      { signed_at: d, lost_at: d }, // Lost wins over signed
      { lost_at: d },
    ] as never)).toEqual({ inFlight: 3, signed: 1 });
  });

  it('is zero for no intakes', () => {
    expect(enterpriseCounts([])).toEqual({ inFlight: 0, signed: 0 });
  });
});

describe('visitorsForBrand', () => {
  const sites = [
    { site_slug: 'colaberry', unique_visitors: 120 },
    { site_slug: 'enterprise', unique_visitors: 30 },
    { site_slug: 'advisor', unique_visitors: 5 },
    { site_slug: 'unknown', unique_visitors: 2 },
  ];
  it('sums the sites that belong to the brand', () => {
    expect(visitorsForBrand(sites, 'colaberry-training')).toBe(120);
    expect(visitorsForBrand(sites, 'colaberry-enterprise')).toBe(30);
  });
  it('puts every unmapped site under unassigned, never into a brand', () => {
    expect(visitorsForBrand(sites, 'unassigned')).toBe(7);
  });
  it('says null (not measured) when no tracked site can belong to the brand, instead of a zero', () => {
    expect(visitorsForBrand(sites, 'refactored')).toBeNull();
  });
  it('a tracked brand whose site had no sessions is a real 0, not not-measured (the breakdown omits empty sites)', () => {
    expect(visitorsForBrand([{ site_slug: 'colaberry', unique_visitors: 9 }], 'colaberry-enterprise')).toBe(0);
    expect(visitorsForBrand([], 'unassigned')).toBe(0);
    expect(visitorsForBrand([], 'refactored')).toBeNull();
  });
});
