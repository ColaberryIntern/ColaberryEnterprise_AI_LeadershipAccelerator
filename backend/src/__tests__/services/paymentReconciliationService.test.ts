/**
 * paymentReconciliationService — the scheduled backstop for the PaySimple
 * side-channel reconciliation gap (2026-07-30). Deliberately conservative:
 * only a prior customer_id link, or an exact email match on a fully
 * settled/posted payment, gets auto-applied. Everything else is flagged,
 * never written, mirroring how the ambiguous/not-yet-settled cases were
 * actually handled by hand the night this was built.
 */

jest.spyOn(console, 'error').mockImplementation(() => undefined);
jest.spyOn(console, 'warn').mockImplementation(() => undefined);

const mockListRecentPayments = jest.fn();
const mockGetCustomerById = jest.fn();
jest.mock('../../services/paysimpleService', () => ({
  listRecentPayments: (...a: any[]) => mockListRecentPayments(...a),
  getCustomerById: (...a: any[]) => mockGetCustomerById(...a),
}));

const mockEnrFindOne = jest.fn();
const mockEnrFindAll = jest.fn();
const mockEnrFindByPk = jest.fn();
const mockCohortIncrement = jest.fn();
// The seat counter is recounted from the rows now (cohortSeatCounter), not incremented.
const mockRecount = jest.fn();
jest.mock('../../services/cohortSeatCounter', () => ({
  recountCohortSeats: (...a: any[]) => mockRecount(...a),
}));
jest.mock('../../models', () => ({
  __esModule: true,
  Enrollment: {
    findOne: (...a: any[]) => mockEnrFindOne(...a),
    findAll: (...a: any[]) => mockEnrFindAll(...a),
    findByPk: (...a: any[]) => mockEnrFindByPk(...a),
  },
  Cohort: {
    increment: (...a: any[]) => mockCohortIncrement(...a),
  },
}));

import { findMatchingEnrollment, reconcilePayment, runPaymentReconciliationSweep } from '../../services/paymentReconciliationService';
import type { PaySimpleCustomer } from '../../services/paysimpleService';

function payment(overrides: Partial<any> = {}) {
  return {
    Id: 999, CustomerId: 111, Amount: 199, Status: 'Settled',
    PaymentDate: '2026-07-27T22:24:12Z', ...overrides,
  };
}
function customer(overrides: Partial<PaySimpleCustomer> = {}): PaySimpleCustomer {
  return { Id: 111, FirstName: 'Test', LastName: 'Student', Email: 'test@example.com', Company: '', ...overrides };
}
function enrollment(overrides: Partial<any> = {}) {
  return {
    id: 'enr-1', full_name: 'Test Student', email: 'test@example.com',
    enrollment_type: 'standard', payment_status: 'pending', cohort_id: 'cohort-1',
    cohort: { id: 'cohort-1', cohort_type: 'accelerator' },
    update: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}
/** An enrollment sitting in the free Open House / prospects bucket. */
function prospectEnrollment(overrides: Partial<any> = {}) {
  return enrollment({
    id: 'prospect-1', cohort_id: 'explorer-cohort',
    cohort: { id: 'explorer-cohort', cohort_type: 'explorer' },
    ...overrides,
  });
}

/**
 * `Enrollment.findOne` serves two different questions inside
 * findMatchingEnrollment: "has this exact payment id already been recorded
 * anywhere?" (checked first) and "is a customer_id already linked?" (checked
 * second). A single `mockResolvedValue` can't distinguish them, so tests
 * route on the `where` clause instead. Defaults to "payment not used yet,
 * no customer_id link" -- the common case -- overridable per test.
 */
function setupFindOne({ alreadyUsedBy = null as any, byCustomerId = null as any } = {}) {
  mockEnrFindOne.mockImplementation(({ where }: any) => {
    if (where.paysimple_payment_id) return Promise.resolve(alreadyUsedBy);
    if (where.paysimple_customer_id) return Promise.resolve(byCustomerId);
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCohortIncrement.mockResolvedValue(undefined);
  setupFindOne();
});

describe('findMatchingEnrollment', () => {
  it('matches by an already-linked paysimple_customer_id first', async () => {
    const enr = enrollment();
    setupFindOne({ byCustomerId: enr });

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'match', enrollment: enr, matchType: 'customer_id' });
    expect(mockEnrFindAll).not.toHaveBeenCalled();
  });

  it('falls back to an exact email match when no customer_id link exists', async () => {
    const enr = enrollment();
    mockEnrFindAll.mockResolvedValue([enr]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'match', enrollment: enr, matchType: 'email' });
  });

  it('prefers a non-explorer candidate when the email matches more than one open enrollment', async () => {
    const explorerDup = enrollment({ id: 'explorer-dup', enrollment_type: 'explorer' });
    const real = enrollment({ id: 'real', enrollment_type: 'standard' });
    mockEnrFindAll.mockResolvedValue([explorerDup, real]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'match', enrollment: real, matchType: 'email' });
  });

  it('reports ambiguous when email matches more than one open standard enrollment', async () => {
    const a = enrollment({ id: 'a' });
    const b = enrollment({ id: 'b' });
    mockEnrFindAll.mockResolvedValue([a, b]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result.kind).toBe('ambiguous');
  });

  it('reports none when nothing matches', async () => {
    mockEnrFindAll.mockResolvedValue([]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'none' });
  });

  /**
   * Regression, caught before it shipped. Lowering MINIMUM_FULL_PAYMENT_AMOUNT
   * to 100 (so the real $149 plan reconciles) made the sweep newly "find" 13
   * payments across 9 people whose ONLY enrollment is a free Open House signup
   * in the prospects bucket. This PaySimple account is shared with the legacy
   * bootcamp, so those are recurring bootcamp drafts, not Accelerator purchases.
   * Auto-applying would have booked bootcamp tuition as Accelerator revenue and
   * granted access nobody bought. Must flag, never write.
   */
  it('refuses to auto-match a payment onto a prospects-cohort enrollment', async () => {
    mockEnrFindAll.mockResolvedValue([prospectEnrollment()]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result.kind).toBe('prospect_only');
  });

  it('still matches a real cohort seat when a prospects duplicate shares the email', async () => {
    const real = enrollment({ id: 'real-seat' });
    mockEnrFindAll.mockResolvedValue([prospectEnrollment(), real]);

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'match', enrollment: real, matchType: 'email' });
  });

  it('reports none for a customer with no email and no customer_id link', async () => {
    const result = await findMatchingEnrollment(customer({ Email: '' }), 111, 999);

    expect(result).toEqual({ kind: 'none' });
    expect(mockEnrFindAll).not.toHaveBeenCalled();
  });

  it('reports none when this exact payment id is already recorded on ANY enrollment, even a different one than an email match would find', async () => {
    // Regression: a student's real seat gets paid under their main email;
    // their still-unpaid Explorer duplicate happens to share that email. A
    // later run must not treat the duplicate as a fresh, legitimate match
    // for the same payment.
    const alreadyReconciledElsewhere = enrollment({ id: 'the-real-paid-row', payment_status: 'paid' });
    setupFindOne({ alreadyUsedBy: alreadyReconciledElsewhere });

    const result = await findMatchingEnrollment(customer(), 111, 999);

    expect(result).toEqual({ kind: 'none' });
    expect(mockEnrFindAll).not.toHaveBeenCalled();
  });

  /**
   * Regression, Dec 2026: a legacy bootcamp draft (shared PaySimple account) dated
   * BEFORE the student's new-platform account existed was matched to that account by
   * email and marked it paid. Four students: payments Nov 26 to Dec 13, accounts
   * created Dec 14 to 16. A payment cannot buy an account that did not exist yet.
   */
  it('refuses to match a payment made before the account existed (paid Dec 13, account Dec 14)', async () => {
    const enr = enrollment({ created_at: new Date('2026-12-14T21:14:50Z') });
    mockEnrFindAll.mockResolvedValue([enr]);

    const result = await findMatchingEnrollment(customer(), 111, 999, '2026-12-13T13:05:18Z');

    expect(result).toEqual({ kind: 'predates_account', candidates: [enr] });
  });

  it('still matches when the account was created first and the payment came after', async () => {
    const enr = enrollment({ created_at: new Date('2026-12-14T21:14:50Z') });
    mockEnrFindAll.mockResolvedValue([enr]);

    const result = await findMatchingEnrollment(customer(), 111, 999, '2026-12-14T21:20:00Z');

    expect(result).toEqual({ kind: 'match', enrollment: enr, matchType: 'email' });
  });

  it('tolerates a payment dated a few hours before the account (clock and day-boundary skew)', async () => {
    const enr = enrollment({ created_at: '2026-12-15T05:00:00Z' });
    mockEnrFindAll.mockResolvedValue([enr]);

    const result = await findMatchingEnrollment(customer(), 111, 999, '2026-12-14T23:30:00Z');

    expect(result.kind).toBe('match');
  });

  it('keeps the old behaviour when either date is missing or unreadable', async () => {
    const enr = enrollment({ created_at: new Date('2026-12-14T21:14:50Z') });
    mockEnrFindAll.mockResolvedValue([enr]);

    expect((await findMatchingEnrollment(customer(), 111, 999)).kind).toBe('match');
    expect((await findMatchingEnrollment(customer(), 111, 999, 'not a date')).kind).toBe('match');
  });

  it('matches the older account when only a newer duplicate predates-fails', async () => {
    const older = enrollment({ id: 'older', created_at: new Date('2026-11-01T00:00:00Z') });
    const newer = enrollment({ id: 'newer', created_at: new Date('2026-12-14T00:00:00Z') });
    mockEnrFindAll.mockResolvedValue([older, newer]);

    const result = await findMatchingEnrollment(customer(), 111, 999, '2026-11-26T08:32:56Z');

    expect(result).toEqual({ kind: 'match', enrollment: older, matchType: 'email' });
  });

  it('does not apply the date rule to an explicit customer_id link', async () => {
    const enr = enrollment({ created_at: new Date('2026-12-14T21:14:50Z') });
    setupFindOne({ byCustomerId: enr });

    const result = await findMatchingEnrollment(customer(), 111, 999, '2026-11-26T08:32:56Z');

    expect(result).toEqual({ kind: 'match', enrollment: enr, matchType: 'customer_id' });
  });
});

describe('reconcilePayment (idempotency)', () => {
  it('marks the enrollment paid and recounts seats once', async () => {
    const enr = enrollment();
    mockEnrFindByPk.mockResolvedValue(enr);

    const applied = await reconcilePayment('enr-1', payment(), 111);

    expect(applied).toBe(true);
    expect(enr.update).toHaveBeenCalledWith(expect.objectContaining({
      payment_status: 'paid', portal_enabled: true, amount_paid: 199, paysimple_payment_id: '999', paysimple_customer_id: '111',
    }));
    expect(mockRecount).toHaveBeenCalledTimes(1);
    expect(mockCohortIncrement).not.toHaveBeenCalled();
  });

  it('is a no-op on a second run against an already-paid enrollment (no double increment)', async () => {
    const enr = enrollment({ payment_status: 'paid' });
    mockEnrFindByPk.mockResolvedValue(enr);

    const applied = await reconcilePayment('enr-1', payment(), 111);

    expect(applied).toBe(false);
    expect(enr.update).not.toHaveBeenCalled();
    expect(mockRecount).not.toHaveBeenCalled();
  });

  it('is a no-op when the enrollment no longer exists', async () => {
    mockEnrFindByPk.mockResolvedValue(null);

    const applied = await reconcilePayment('gone', payment(), 111);

    expect(applied).toBe(false);
    expect(mockRecount).not.toHaveBeenCalled();
  });
});

describe('runPaymentReconciliationSweep', () => {
  it('auto-reconciles a high-confidence settled email match', async () => {
    mockListRecentPayments.mockResolvedValue([payment()]);
    mockGetCustomerById.mockResolvedValue(customer());
    const enr = enrollment();
    mockEnrFindAll.mockResolvedValue([enr]);
    mockEnrFindByPk.mockResolvedValue(enr);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(1);
    expect(result.autoReconciled[0].matchType).toBe('email');
    expect(result.flagged).toHaveLength(0);
  });

  it('flags rather than applies an Authorized (not yet settled) payment with no prior customer_id link', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Status: 'Authorized' })]);
    mockGetCustomerById.mockResolvedValue(customer());
    mockEnrFindAll.mockResolvedValue([enrollment()]);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(1);
    expect(result.flagged[0].status).toBe('Authorized');
    expect(mockRecount).not.toHaveBeenCalled();
  });

  it('auto-reconciles an Authorized payment when the customer_id was already linked (higher trust)', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Status: 'Authorized' })]);
    mockGetCustomerById.mockResolvedValue(customer());
    const enr = enrollment();
    setupFindOne({ byCustomerId: enr });
    mockEnrFindByPk.mockResolvedValue(enr);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(1);
    expect(result.autoReconciled[0].matchType).toBe('customer_id');
  });

  it('flags ambiguous email matches without writing anything', async () => {
    mockListRecentPayments.mockResolvedValue([payment()]);
    mockGetCustomerById.mockResolvedValue(customer());
    mockEnrFindAll.mockResolvedValue([enrollment({ id: 'a' }), enrollment({ id: 'b' })]);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(1);
    expect(mockRecount).not.toHaveBeenCalled();
  });

  it('skips a payment with no matching enrollment at all, without erroring', async () => {
    mockListRecentPayments.mockResolvedValue([payment()]);
    mockGetCustomerById.mockResolvedValue(customer());
    mockEnrFindAll.mockResolvedValue([]);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });

  it('skips a payment already reconciled onto a different enrollment than an email match would find (no duplicate seat)', async () => {
    mockListRecentPayments.mockResolvedValue([payment()]);
    mockGetCustomerById.mockResolvedValue(customer());
    setupFindOne({ alreadyUsedBy: enrollment({ id: 'the-real-row', payment_status: 'paid' }) });
    // Would otherwise "find" this still-unpaid duplicate via the email lookup.
    mockEnrFindAll.mockResolvedValue([enrollment({ id: 'stray-duplicate' })]);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(0);
    expect(mockRecount).not.toHaveBeenCalled();
    expect(mockEnrFindAll).not.toHaveBeenCalled();
  });

  it('ignores Failed/Voided payments entirely', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Status: 'Failed' }), payment({ Id: 2, Status: 'Voided' })]);

    const result = await runPaymentReconciliationSweep();

    expect(result.scanned).toBe(0);
    expect(mockGetCustomerById).not.toHaveBeenCalled();
  });

  it('never treats the $50 Open House seat-hold deposit as a completed payment', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Amount: 50 }), payment({ Id: 2, Amount: 50 })]);

    const result = await runPaymentReconciliationSweep();

    expect(result.scanned).toBe(0);
    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(0);
    expect(mockGetCustomerById).not.toHaveBeenCalled();
  });

  /**
   * Regression: MINIMUM_FULL_PAYMENT_AMOUNT was pinned at 199 (the old Monthly
   * price) while real students were paying the $149 annual rate. Those payments
   * were filtered out before the customer lookup, so they never reconciled and
   * the students stayed locked out of the portal despite having paid. This test
   * previously asserted the OPPOSITE (that $149 was correctly skipped), which is
   * how the bug survived. Hellen Muhonja and Firas Baidhani both hit it live.
   */
  it('flags, never writes, a payment whose only match is a prospects-cohort signup', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Amount: 149 })]);
    mockGetCustomerById.mockResolvedValue(customer());
    mockEnrFindAll.mockResolvedValue([prospectEnrollment()]);

    const result = await runPaymentReconciliationSweep();

    expect(result.autoReconciled).toHaveLength(0);
    expect(result.flagged).toHaveLength(1);
    expect(result.flagged[0].reason).toMatch(/prospects enrollment/i);
    expect(mockRecount).not.toHaveBeenCalled();
  });

  it('flags as predates_account, and never writes, a legacy payment made before the account existed', async () => {
    // Dec 2026 case: bootcamp draft on Nov 26, new-platform account Dec 14.
    mockListRecentPayments.mockResolvedValue([payment({ Amount: 250, PaymentDate: '2026-11-26T08:32:56Z' })]);
    mockGetCustomerById.mockResolvedValue(customer());
    const enr = enrollment({ created_at: new Date('2026-12-14T16:28:19Z') });
    mockEnrFindAll.mockResolvedValue([enr]);
    mockEnrFindByPk.mockResolvedValue(enr);

    const first = await runPaymentReconciliationSweep();
    const second = await runPaymentReconciliationSweep();

    for (const result of [first, second]) {
      expect(result.autoReconciled).toHaveLength(0);
      expect(result.flagged).toHaveLength(1);
      expect(result.flagged[0].category).toBe('predates_account');
    }
    expect(mockEnrFindByPk).not.toHaveBeenCalled();
    expect(enr.update).not.toHaveBeenCalled();
    expect(mockRecount).not.toHaveBeenCalled();
  });

  it('reconciles a $149 payment (the current annual-billed monthly rate), not just $199', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Amount: 149 })]);
    mockGetCustomerById.mockResolvedValue(customer());
    const enr = enrollment();
    mockEnrFindAll.mockResolvedValue([enr]);
    mockEnrFindByPk.mockResolvedValue(enr);

    const result = await runPaymentReconciliationSweep();

    expect(result.scanned).toBe(1);
    expect(mockGetCustomerById).toHaveBeenCalled();
    expect(result.autoReconciled).toHaveLength(1);
    expect(result.autoReconciled[0].amount).toBe(149);
  });

  it('does not crash and reports an error when PaySimple itself is unreachable', async () => {
    mockListRecentPayments.mockRejectedValue(new Error('PaySimple API error 503: upstream unavailable'));

    const result = await runPaymentReconciliationSweep();

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/upstream unavailable/);
    expect(result.autoReconciled).toHaveLength(0);
  });

  it('records a per-payment error and continues processing the rest of the batch', async () => {
    mockListRecentPayments.mockResolvedValue([payment({ Id: 1 }), payment({ Id: 2, CustomerId: 222 })]);
    mockGetCustomerById
      .mockRejectedValueOnce(new Error('customer lookup failed'))
      .mockResolvedValueOnce(customer());
    const enr = enrollment();
    mockEnrFindAll.mockResolvedValue([enr]);
    mockEnrFindByPk.mockResolvedValue(enr);

    const result = await runPaymentReconciliationSweep();

    expect(result.errors).toHaveLength(1);
    expect(result.autoReconciled).toHaveLength(1);
  });

  it('dry run reports what it would do without writing anything', async () => {
    mockListRecentPayments.mockResolvedValue([payment()]);
    mockGetCustomerById.mockResolvedValue(customer());
    const enr = enrollment();
    mockEnrFindAll.mockResolvedValue([enr]);

    const result = await runPaymentReconciliationSweep({ dryRun: true });

    expect(result.autoReconciled).toHaveLength(1);
    expect(enr.update).not.toHaveBeenCalled();
    expect(mockRecount).not.toHaveBeenCalled();
  });
});
