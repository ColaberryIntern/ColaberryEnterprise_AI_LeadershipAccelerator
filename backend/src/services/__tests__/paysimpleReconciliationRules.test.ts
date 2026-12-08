import {
  ClassifiedPayment,
  KnownAttribution,
  ListedPayment,
  MemberIndexEntry,
  classify,
  fmtUsd,
  inWindow,
  reconcile,
  suggestHints,
  toCents,
} from '../paysimpleReconciliationRules';

const SINCE = new Date('2026-12-01T00:00:00Z');
const UNTIL = new Date('2026-12-31T23:59:59Z');

const pay = (over: Partial<ListedPayment> = {}): ListedPayment => ({
  id: '1001',
  amountCents: 89400,
  status: 'Settled',
  paymentDate: '2026-12-03T18:00:00Z',
  scheduleId: null,
  customerId: '55',
  customerName: 'Ada Lovelace',
  ...over,
});

const known = (paymentIds: string[] = [], scheduleIds: string[] = []): KnownAttribution => ({
  paymentIds: new Set(paymentIds),
  scheduleIds: new Set(scheduleIds),
});

describe('toCents', () => {
  it('converts dollars without float drift', () => {
    expect(toCents(894)).toBe(89400);
    expect(toCents(447.5)).toBe(44750);
    expect(toCents('199.99')).toBe(19999);
  });

  it('treats unreadable amounts as zero rather than NaN', () => {
    expect(toCents(null)).toBe(0);
    expect(toCents(undefined)).toBe(0);
    expect(toCents('not a number')).toBe(0);
  });

  it('sums 0.1-style amounts exactly, which is the point of cents', () => {
    const total = [0.1, 0.2].reduce((s, d) => s + toCents(d), 0);
    expect(total).toBe(30);
  });
});

describe('inWindow', () => {
  const s = SINCE.getTime();
  const u = UNTIL.getTime();

  it('includes the window boundaries', () => {
    expect(inWindow('2026-12-01T00:00:00Z', s, u)).toBe(true);
    expect(inWindow('2026-12-31T23:59:59Z', s, u)).toBe(true);
  });

  it('excludes a payment one millisecond outside either edge', () => {
    expect(inWindow('2026-11-30T23:59:59.999Z', s, u)).toBe(false);
    expect(inWindow('2027-01-01T00:00:00.000Z', s, u)).toBe(false);
  });

  it('keeps an undated or unparseable payment, because hiding money is the worse failure', () => {
    expect(inWindow(null, s, u)).toBe(true);
    expect(inWindow('whenever', s, u)).toBe(true);
  });
});

describe('classify', () => {
  it('attributes a payment whose id our app recorded', () => {
    const c = classify(pay({ id: '7' }), known(['7']), SINCE.getTime(), UNTIL.getTime());
    expect(c.bucket).toBe('attributed');
    expect(c.attributedBy).toBe('payment_id');
  });

  it('attributes a charge made on a schedule our app recorded', () => {
    const c = classify(pay({ id: '8', scheduleId: '4242' }), known([], ['4242']), SINCE.getTime(), UNTIL.getTime());
    expect(c.bucket).toBe('attributed');
    expect(c.attributedBy).toBe('schedule_id');
  });

  it("treats PaySimple's 0 schedule id as no schedule", () => {
    const c = classify(pay({ id: '9', scheduleId: '0' }), known([], ['0']), SINCE.getTime(), UNTIL.getTime());
    expect(c.bucket).toBe('unattributed');
  });

  it('leaves collected money we cannot tie to anyone as unattributed, never as revenue', () => {
    const c = classify(pay({ id: '10' }), known(), SINCE.getTime(), UNTIL.getTime());
    expect(c.bucket).toBe('unattributed');
    expect(c.attributedBy).toBeNull();
  });

  it('does not count a failed or voided payment as collected', () => {
    for (const status of ['Failed', 'Voided', 'Refunded', 'Returned', 'Chargeback']) {
      expect(classify(pay({ status }), known(), SINCE.getTime(), UNTIL.getTime()).bucket).toBe('not_collected');
    }
  });

  it('counts every status PaySimple uses for money that arrived', () => {
    for (const status of ['Settled', 'settled', 'Authorized', 'Posted', 'Captured']) {
      expect(classify(pay({ status }), known(), SINCE.getTime(), UNTIL.getTime()).bucket).toBe('unattributed');
    }
  });

  it('windows an old charge out even when it is settled and ours', () => {
    const c = classify(
      pay({ id: '11', paymentDate: '2024-05-01T00:00:00Z' }),
      known(['11']),
      SINCE.getTime(),
      UNTIL.getTime(),
    );
    expect(c.bucket).toBe('out_of_window');
  });
});

describe('reconcile', () => {
  it('splits a window into attributed, unattributed and reversed money', () => {
    const r = reconcile(
      [
        pay({ id: '1', amountCents: 89400 }),
        pay({ id: '2', amountCents: 89400 }),
        pay({ id: '3', amountCents: 44700 }),
        pay({ id: '4', amountCents: 19900, status: 'Failed' }),
        pay({ id: '5', amountCents: 450000, paymentDate: '2023-02-02T00:00:00Z' }),
      ],
      known(['1']),
      SINCE,
      UNTIL,
    );

    expect(r.attributed).toEqual({ count: 1, amountCents: 89400 });
    expect(r.unattributed).toEqual({ count: 2, amountCents: 134100 });
    expect(r.notCollected).toEqual({ count: 1, amountCents: 19900 });
    expect(r.outOfWindow).toEqual({ count: 1, amountCents: 450000 });
    // The honest cash number is attributed PLUS unattributed; the gap is what needs a human.
    expect(r.collected).toEqual({ count: 3, amountCents: 223500 });
  });

  it('counts a payment once when the gateway repeats it across pages', () => {
    const dup = pay({ id: '77', amountCents: 10000 });
    const r = reconcile([dup, { ...dup }, { ...dup }], known(), SINCE, UNTIL);
    expect(r.listedCount).toBe(1);
    expect(r.unattributed).toEqual({ count: 1, amountCents: 10000 });
  });

  it('is idempotent: the same inputs give an identical report every run', () => {
    const rows = [pay({ id: '1' }), pay({ id: '2', status: 'Failed' }), pay({ id: '3', scheduleId: '9' })];
    const a = reconcile(rows, known(['1'], ['9']), SINCE, UNTIL);
    const b = reconcile(rows, known(['1'], ['9']), SINCE, UNTIL);
    expect(b).toEqual(a);
  });

  it('does not mutate the payments it was given', () => {
    const rows = [pay({ id: '1' })];
    const before = JSON.stringify(rows);
    reconcile(rows, known(), SINCE, UNTIL);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('returns empty totals for an empty gateway response rather than throwing', () => {
    const r = reconcile([], known(), SINCE, UNTIL);
    expect(r.listedCount).toBe(0);
    expect(r.collected).toEqual({ count: 0, amountCents: 0 });
    expect(r.unattributedRows).toEqual([]);
  });

  it('puts the newest unattributed payment first, because that is the one still recoverable', () => {
    const r = reconcile(
      [
        pay({ id: 'old', paymentDate: '2026-12-02T00:00:00Z' }),
        pay({ id: 'new', paymentDate: '2026-12-20T00:00:00Z' }),
        pay({ id: 'mid', paymentDate: '2026-12-10T00:00:00Z' }),
      ],
      known(),
      SINCE,
      UNTIL,
    );
    expect(r.unattributedRows.map((x) => x.id)).toEqual(['new', 'mid', 'old']);
  });
});

describe('suggestHints', () => {
  const members: MemberIndexEntry[] = [
    { enrollmentId: 'e1', fullName: 'Ada Lovelace', email: 'ada@example.com' },
    { enrollmentId: 'e2', fullName: 'Grace Hopper', email: 'grace@example.com' },
    { enrollmentId: 'e3', fullName: 'Grace Hopper', email: 'grace.h@example.com' },
  ];

  const row = (over: Partial<ClassifiedPayment> = {}): ClassifiedPayment => ({
    ...pay(),
    bucket: 'unattributed',
    attributedBy: null,
    ...over,
  });

  it('suggests the single member whose name matches the payer', () => {
    const h = suggestHints([row({ customerName: 'ada  LOVELACE' })], members);
    expect(h).toHaveLength(1);
    expect(h[0].enrollmentId).toBe('e1');
    expect(h[0].basis).toBe('exact_name');
  });

  it('never marks a hint as applied, so no caller can mistake it for a decision', () => {
    const h = suggestHints([row()], members);
    expect(h[0].applied).toBe(false);
  });

  it('gives NO hint when the name matches two members, because the ambiguous one gets accepted', () => {
    expect(suggestHints([row({ customerName: 'Grace Hopper' })], members)).toEqual([]);
  });

  it('gives no hint for an unknown or missing payer name', () => {
    expect(suggestHints([row({ customerName: 'Nobody Here' })], members)).toEqual([]);
    expect(suggestHints([row({ customerName: null })], members)).toEqual([]);
    expect(suggestHints([row({ customerName: '   ' })], members)).toEqual([]);
  });

  it('ignores members with no name rather than matching them to blank payers', () => {
    const h = suggestHints([row({ customerName: null })], [{ enrollmentId: 'x', fullName: null, email: null }]);
    expect(h).toEqual([]);
  });
});

describe('fmtUsd', () => {
  it('renders cents as dollars with separators', () => {
    expect(fmtUsd(89400)).toBe('$894.00');
    expect(fmtUsd(223500)).toBe('$2,235.00');
    expect(fmtUsd(0)).toBe('$0.00');
    expect(fmtUsd(-1999)).toBe('-$19.99');
  });
});
