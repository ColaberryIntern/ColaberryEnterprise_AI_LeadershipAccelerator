import {
  centsToDollars, CUSTOMER_INPUT, dollarsToCents, MAX_COMMISSION_MONTHS, monthlyCommissionCents, monthsToAdd, nextStatus,
  partnerSlug, partnerSourceName,
} from '../partnerRules';

/** SP2.2 rules with no I/O: slug and name shape, the 10% x 12 months commission math, the status moves. */
describe('partner source shape', () => {
  it('slug is partner-<pack>-<first 8 of the profile id>', () => {
    expect(partnerSlug('insurance', 'A1B2C3D4-0000-4000-8000-000000000001')).toBe('partner-insurance-a1b2c3d4');
  });
  it('name is "<partner> (<industry>)", capped at 200 with the suffix kept', () => {
    expect(partnerSourceName(' Pat Example ', 'insurance agency')).toBe('Pat Example (insurance agency)');
    const long = partnerSourceName('P'.repeat(400), 'insurance agency');
    expect(long).toHaveLength(200);
    expect(long.endsWith(' (insurance agency)')).toBe(true);
  });
});

describe('commission math', () => {
  it('is 10% of the monthly fee, rounded to the cent', () => {
    expect(monthlyCommissionCents(49_900)).toBe(4_990);
    expect(monthlyCommissionCents(1)).toBe(0);
    expect(monthlyCommissionCents(5)).toBe(1);
    expect(monthlyCommissionCents(12_345)).toBe(1_235);
  });
  it('refuses a zero, negative or fractional fee', () => {
    for (const bad of [0, -100, 10.5]) expect(() => monthlyCommissionCents(bad)).toThrow(/positive whole number/);
  });
  it('covers at most 12 months and never removes a recorded month', () => {
    expect(monthsToAdd(1, 0)).toBe(1);
    expect(monthsToAdd(12, 0)).toBe(12);
    expect(monthsToAdd(30, 0)).toBe(MAX_COMMISSION_MONTHS);
    expect(monthsToAdd(13, 12)).toBe(0);
    expect(monthsToAdd(2, 5)).toBe(0);
  });
  it('cents and dollars convert without float drift', () => {
    expect(centsToDollars(4990)).toBe('49.90');
    expect(centsToDollars(5)).toBe('0.05');
    expect(dollarsToCents('49.90')).toBe(4990);
    expect(dollarsToCents(0.29)).toBe(29);
    expect(dollarsToCents(null)).toBe(0);
    expect(dollarsToCents('not a number')).toBe(0);
  });
});

describe('customer input', () => {
  const ok = { source_id: '00000000-0000-4000-8000-000000000001', customer_name: 'Sample Agency', contact_email: ' Owner@Example.COM ', monthly_fee_cents: 49_900, months_billed: 1 };
  it('lowercases the email and accepts the minimum body', () => {
    expect(CUSTOMER_INPUT.parse(ok).contact_email).toBe('owner@example.com');
  });
  it('refuses unknown keys, a bad email, a zero fee and zero months', () => {
    for (const bad of [{ ...ok, extra: 1 }, { ...ok, contact_email: 'nope' }, { ...ok, monthly_fee_cents: 0 }, { ...ok, months_billed: 0 }, { ...ok, monthly_fee_cents: 1.5 }]) {
      expect(CUSTOMER_INPUT.safeParse(bad).success).toBe(false);
    }
  });
});

describe('status moves', () => {
  it('pending to approved to paid; repeats are no-ops', () => {
    expect(nextStatus('pending', 'approve')).toEqual({ to: 'approved', changed: true });
    expect(nextStatus('approved', 'approve')).toEqual({ to: 'approved', changed: false });
    expect(nextStatus('approved', 'paid')).toEqual({ to: 'paid', changed: true });
    expect(nextStatus('paid', 'paid')).toEqual({ to: 'paid', changed: false });
  });
  it('never pays an unapproved month and never re-approves a paid one', () => {
    expect(() => nextStatus('pending', 'paid')).toThrow(/approved before/);
    expect(() => nextStatus('paid', 'approve')).toThrow(/cannot be approved/);
  });
});
