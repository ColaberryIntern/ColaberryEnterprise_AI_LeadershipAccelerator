import { ChargeLink, LedgerPayment, isCollectedStatus, isPaymentId, normalizeScheduleId, planLedger } from '../paysimpleChargeRules';

const pay = (id: string, o: Partial<LedgerPayment> = {}): LedgerPayment => ({
  id, amount: 199, status: 'Settled', paymentDate: '2026-11-01T00:00:00Z', scheduleId: null, ...o,
});
const link = (o: Partial<ChargeLink>): ChargeLink => ({
  kind: 'payment', id: '1', enrollmentId: 'enr-a', subscriptionId: null, source: 'subscription', ...o,
});
const map = (...ps: LedgerPayment[]) => new Map(ps.map((p) => [p.id, p]));

describe('paysimpleChargeRules', () => {
  it.each([
    ['Settled', true], ['Posted', true], ['authorized', true],
    ['Failed', false], ['Reversed', false], ['Returned', false], ['RefundSettled', false], ['', false], [null, false],
  ])('status %s collected = %s', (status, expected) => {
    expect(isCollectedStatus(status as string | null)).toBe(expected);
  });

  it('treats PaySimple schedule 0 or blank as no schedule', () => {
    expect(normalizeScheduleId(0)).toBeNull();
    expect(normalizeScheduleId('')).toBeNull();
    expect(normalizeScheduleId(null)).toBeNull();
    expect(normalizeScheduleId(4511900)).toBe('4511900');
  });

  it('accepts only digit payment ids, so nothing else can reach a PaySimple URL', () => {
    expect(isPaymentId('155621427')).toBe(true);
    for (const bad of ['', 'abc', '12/../34', '1'.repeat(21), 12]) expect(isPaymentId(bad)).toBe(false);
  });

  it('counts one payment once even when several rows record it', () => {
    const { rows } = planLedger([
      link({ source: 'enrollment', enrollmentId: 'enr-b' }),
      link({ source: 'subscription', subscriptionId: 'sub-a' }),
      link({ source: 'subscription', subscriptionId: 'sub-dup' }),
    ], map(pay('1')));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ linkSource: 'subscription', subscriptionId: 'sub-a', enrollmentId: 'enr-a' });
  });

  it('a manual link outranks every other record of the same payment', () => {
    const { rows } = planLedger([
      link({ source: 'subscription', subscriptionId: 'sub-a' }),
      link({ source: 'manual', enrollmentId: 'enr-m', subscriptionId: 'sub-m' }),
    ], map(pay('1')));
    expect(rows[0]).toMatchObject({ linkSource: 'manual', enrollmentId: 'enr-m', subscriptionId: 'sub-m' });
  });

  it('links autopay charges by our schedule id, and ignores other schedules on the shared gateway', () => {
    const { rows } = planLedger(
      [link({ kind: 'schedule', id: '900', source: 'schedule', subscriptionId: 'sub-a' })],
      map(pay('7', { scheduleId: '900' }), pay('8', { scheduleId: '901', amount: 250 }), pay('9')),
    );
    expect(rows.map((r) => r.paysimplePaymentId)).toEqual(['7']);
    expect(rows[0]).toMatchObject({ scheduleId: '900', linkSource: 'schedule', subscriptionId: 'sub-a' });
  });

  it('keeps failed and reversed charges, marked not collected, so status changes are visible', () => {
    const { rows } = planLedger([link({ id: '1' }), link({ id: '2' })],
      map(pay('1', { status: 'Reversed' }), pay('2', { status: 'Returned' })));
    expect(rows.map((r) => r.collected)).toEqual([false, false]);
  });

  it('reports a linked id PaySimple did not return instead of guessing', () => {
    const { rows, missing } = planLedger([link({ id: '1' }), link({ id: '2' })], map(pay('1')));
    expect(rows).toHaveLength(1);
    expect(missing).toEqual(['2']);
  });

  it('stores cents exactly and handles empty input', () => {
    expect(planLedger([link({})], map(pay('1', { amount: 1788 }))).rows[0].amountCents).toBe(178800);
    expect(planLedger([], new Map())).toEqual({ rows: [], missing: [] });
  });

  it('is deterministic: the same input, in any order, gives the same rows', () => {
    const links = [link({ id: '2' }), link({ id: '1' }), link({ kind: 'schedule', id: '900', source: 'schedule' })];
    const payments = map(pay('1'), pay('2'), pay('3', { scheduleId: '900' }));
    expect(planLedger([...links].reverse(), payments)).toEqual(planLedger(links, payments));
  });
});
