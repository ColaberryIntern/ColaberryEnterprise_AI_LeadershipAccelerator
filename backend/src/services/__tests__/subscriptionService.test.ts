import {
  PLANS, planChargeAmount, isSubscriptionRef, isNonPayingCohortName, getSubscription, startCheckout, activateByRef, cancelSubscription, confirmCheckout,
  billingAnchorMs, periodEndMs, anniversaryDayOfMonth,
  grantFreeAccess, revokeFreeAccess, activeCompEnrollmentIds,
} from '../subscriptionService';
import { Enrollment, Cohort, Subscription, AccountCredit } from '../../models';
import { findOrCreateCustomer, createPaymentLink, getCustomerByIdStrict } from '../paysimpleService';
import { PaySimpleError } from '../paysimpleErrors';
import { noteCheckoutOutage } from '../billing/checkoutOutage';
import { retireRedundantExplorerAccounts } from '../enrollmentService';
import { env } from '../../config/env';

jest.mock('../../config/env', () => ({ env: { paysimpleApiUser: 'u', paysimpleApiKey: 'k', paymentMode: 'test' } }));
jest.mock('../../models', () => ({
  Enrollment: { findByPk: jest.fn(), findAll: jest.fn() },
  Cohort: { findByPk: jest.fn(), findAll: jest.fn() },
  Subscription: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() },
  AccountCredit: { findAll: jest.fn(), update: jest.fn() },
}));
jest.mock('../paysimpleService', () => ({ findOrCreateCustomer: jest.fn(), createPaymentLink: jest.fn(), getCustomerByIdStrict: jest.fn() }));
// The alert writes system_settings and sends email; its own suite covers that. Classification stays real.
jest.mock('../billing/checkoutOutage', () => ({ ...jest.requireActual('../billing/checkoutOutage'), noteCheckoutOutage: jest.fn().mockResolvedValue('sent') }));
jest.mock('../openHouseService', () => ({ isDemoCohortName: (n: string) => /demo|test|sandbox/i.test(n || '') }));
jest.mock('../enrollmentService', () => ({ retireRedundantExplorerAccounts: jest.fn() }));
// The real one calls PaySimple and writes SQL. Mocked here so the supersede tests can
// drive both outcomes — suspended and not — which is the whole point of that branch.
// Transition offer: terms + paid alert are driven per-case; the pure surcharge rule stays real.
jest.mock('../billing/checkoutOffers', () => ({
  ...jest.requireActual('../billing/checkoutOffers'),
  resolveTransitionTerms: (...a: unknown[]) => mockTransitionTerms(...a),
  afterTransitionPaid: (...a: unknown[]) => mockAfterTransitionPaid(...a),
}));
jest.mock('../subscriptionScheduleService', () => ({
  suspendScheduleForSubscription: (...a: unknown[]) => mockSuspendSchedule(...a),
}));

const NOW = Date.UTC(2026, 6, 15, 12);
const mockRetireExplorer = retireRedundantExplorerAccounts as jest.Mock;
const mockSuspendSchedule = jest.fn();
const mockTransitionTerms = jest.fn();
const mockAfterTransitionPaid = jest.fn();

describe('subscriptionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (env as any).paysimpleApiUser = 'u';
    (env as any).paysimpleApiKey = 'k';
    (env as any).paymentMode = 'test';
    // Defaults: no cohorts configured. Tests override per-case.
    (Cohort.findAll as jest.Mock).mockResolvedValue([]);
    (Cohort.findByPk as jest.Mock).mockResolvedValue(null);
    // Default: no account credit. Credit tests override per-case.
    (AccountCredit.findAll as jest.Mock).mockResolvedValue([]);
    // Default: no other subscription rows on the enrollment (activateByRef's
    // supersede scan). Renewal tests override per-case.
    (Subscription.findAll as jest.Mock).mockResolvedValue([]);
    mockRetireExplorer.mockResolvedValue(undefined);
    // Default: a schedule suspends cleanly. The failure path is driven per-case.
    mockSuspendSchedule.mockResolvedValue({ suspended: true });
    mockTransitionTerms.mockResolvedValue({ surchargeCents: 0 });
    mockAfterTransitionPaid.mockResolvedValue('skipped');
  });

  describe('plans + helpers', () => {
    it('derives the annual charge as per_month × 12, monthly as per_month', () => {
      // Test amounts now; the ×12 rule keeps real prices correct on swap-in.
      expect(planChargeAmount({ per_month: 0.15, cadence: 'year' })).toBe(1.8);
      expect(planChargeAmount({ per_month: 0.19, cadence: 'month' })).toBe(0.19);
      expect(planChargeAmount({ per_month: 149, cadence: 'year' })).toBe(1788);
      expect(planChargeAmount({ per_month: 199, cadence: 'month' })).toBe(199);
      expect(PLANS.annual.price).toBe(1788);
      expect(PLANS.annual.amount_cents).toBe(178800);
      expect(PLANS.annual.per_month).toBe(149);
      expect(PLANS.monthly.price).toBe(199);
    });
    it('recognizes a subscription external_id', () => {
      expect(isSubscriptionRef('SUB-abc-123')).toBe(true);
      expect(isSubscriptionRef('CB-1-2')).toBe(false);
      expect(isSubscriptionRef(undefined)).toBe(false);
    });
    it('never treats the Explorer/prospect/demo cohorts as a paying target', () => {
      expect(isNonPayingCohortName('Explorer — Prospects')).toBe(true);
      expect(isNonPayingCohortName('Timeline Demo Cohort')).toBe(true);
      expect(isNonPayingCohortName('Cohort - July 2026')).toBe(false);
      expect(isNonPayingCohortName('Cohort 1 — July 2026')).toBe(false);
    });
  });

  describe('free access (comped seats)', () => {
    it('grantFreeAccess: creates an active comp subscription and flips the enrollment to a paid member', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'staff@example.com', cohort_id: 'c1', enrolled_at: null, update });
      (Enrollment.findAll as jest.Mock).mockResolvedValue([{ id: 'e1' }]); // no siblings beyond itself
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (Subscription.create as jest.Mock).mockImplementation(async (attrs: any) => ({ id: 'sub1', ...attrs }));

      const sub = await grantFreeAccess('e1', NOW);

      expect(Subscription.create).toHaveBeenCalledWith(expect.objectContaining({
        enrollment_id: 'e1', plan: 'comp', status: 'active', amount_cents: 0,
      }));
      expect((Subscription.create as jest.Mock).mock.calls[0][0].payment_ref).toMatch(/^COMP-e1-/);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        tier: 'member', payment_status: 'paid', status: 'active', portal_enabled: true, amount_paid: 0,
      }));
      // C10.17 Phase 2: `enrollment_type: 'standard'` was in that objectContaining and is
      // gone. Asserted as an absence as well, because `objectContaining` ignores extra keys
      // and would happily pass if the write came back.
      expect(update.mock.calls[0][0]).not.toHaveProperty('enrollment_type');
      expect((sub as any).plan).toBe('comp');
      // grantFreeAccess shares grantMembership with activateByRef, so a comped
      // student's lingering Explorer duplicate gets retired the same way.
      expect(mockRetireExplorer).toHaveBeenCalledWith('staff@example.com', 'e1');
    });

    it('grantFreeAccess: idempotent — reuses an existing active comp (no new row)', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', cohort_id: 'c1', enrolled_at: null, update });
      (Subscription.findOne as jest.Mock).mockResolvedValue({ id: 'existing', plan: 'comp', status: 'active' });

      const sub = await grantFreeAccess('e1', NOW);

      expect(Subscription.create).not.toHaveBeenCalled();
      expect((sub as any).id).toBe('existing');
      expect(update).toHaveBeenCalled(); // membership grant is still (idempotently) applied
    });

    it('grantFreeAccess: idempotent across sibling enrollments — does not create a second comp row when a SIBLING already holds an active one', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'brianna@example.com', cohort_id: 'c1', enrolled_at: null, update });
      (Enrollment.findAll as jest.Mock).mockResolvedValue([{ id: 'e1' }, { id: 'e2' }]);
      const existingSub = { id: 'existing-on-e2', enrollment_id: 'e2', plan: 'comp', status: 'active' };
      (Subscription.findOne as jest.Mock).mockResolvedValue(existingSub);

      const sub = await grantFreeAccess('e1', NOW);

      expect(Subscription.create).not.toHaveBeenCalled();
      expect((sub as any).id).toBe('existing-on-e2');
      expect((Subscription.findOne as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({
        where: expect.objectContaining({ enrollment_id: ['e1', 'e2'], plan: 'comp', status: 'active' }),
      }));
    });

    it('grantFreeAccess: throws NotFoundError when the enrollment is missing', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(null);
      await expect(grantFreeAccess('nope', NOW)).rejects.toMatchObject({ error_class: 'NotFoundError' });
      expect(Subscription.create).not.toHaveBeenCalled();
    });

    it('revokeFreeAccess: cancels an active comp and returns true', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: null });
      (Subscription.findAll as jest.Mock).mockResolvedValue([{ id: 'sub1', update }]);
      const ok = await revokeFreeAccess('e1', NOW);
      expect(ok).toBe(true);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled', cancel_reason: 'comp_revoked' }));
    });

    it('revokeFreeAccess: returns false when there is no active comp', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: null });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      await expect(revokeFreeAccess('e1', NOW)).resolves.toBe(false);
    });

    it('revokeFreeAccess: cancels the active comp even when it lives on a SIBLING enrollment, not the requested id (Brianna Woodard shape, 2026-07-31)', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'explorer-row', email: 'brianna@example.com' });
      (Enrollment.findAll as jest.Mock).mockResolvedValue([{ id: 'explorer-row' }, { id: 'member-row' }]);
      const siblingSub = { id: 'sub-on-member-row', enrollment_id: 'member-row', update: jest.fn() };
      (Subscription.findAll as jest.Mock).mockResolvedValue([siblingSub]);

      const ok = await revokeFreeAccess('explorer-row', NOW);

      expect(ok).toBe(true);
      expect(siblingSub.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled', cancel_reason: 'comp_revoked' }));
      expect((Subscription.findAll as jest.Mock).mock.calls[0][0]).toEqual(expect.objectContaining({
        where: expect.objectContaining({ enrollment_id: ['explorer-row', 'member-row'], plan: 'comp', status: 'active' }),
      }));
    });

    it('activeCompEnrollmentIds: empty input short-circuits with no query', async () => {
      const set = await activeCompEnrollmentIds([]);
      expect(set.size).toBe(0);
      expect(Subscription.findAll).not.toHaveBeenCalled();
    });

    it('activeCompEnrollmentIds: returns the enrollments holding an active comp', async () => {
      (Subscription.findAll as jest.Mock).mockResolvedValue([{ enrollment_id: 'e1' }]);
      const set = await activeCompEnrollmentIds(['e1', 'e2']);
      expect(set.has('e1')).toBe(true);
      expect(set.has('e2')).toBe(false);
    });

    it('startCheckout rejects the comp plan — comp is admin-granted, never self-serve', async () => {
      const res = await startCheckout('e1', 'comp' as any, NOW);
      expect(res).toEqual({ ok: false, reason: 'unknown_plan' });
      expect(Subscription.create).not.toHaveBeenCalled();
      expect(createPaymentLink).not.toHaveBeenCalled();
    });
  });

  describe('billing anchor', () => {
    // The rule, in the owner's words on 2026-10-30: "If they started on the 3rd,
    // then that lasts them to next month on the 3rd, or next year on the 3rd for
    // yearly." Enrollment is rolling, so the anniversary is the signup date and
    // nothing else moves it.
    it('anchors on the signup date even when a class starts later', () => {
      // NOW is July 15, class starts July 23. This USED to return July 23, which
      // is the behavior rolling enrollment retired.
      expect(billingAnchorMs(NOW, '2026-07-23')).toBe(NOW);
    });
    it('anchors on the signup date once class has started', () => {
      expect(billingAnchorMs(NOW, '2026-07-01')).toBe(NOW);
      expect(billingAnchorMs(NOW, '2026-07-15')).toBe(NOW);
    });
    it('ignores the class date entirely, so the answer cannot vary by cohort', () => {
      // The defect this closes: two people paying the same afternoon used to get
      // different renewal dates depending on which cohort their enrollment landed in.
      for (const cohortStart of [null, undefined, 'not-a-date', '2026-01-01', '2027-12-31']) {
        expect(billingAnchorMs(NOW, cohortStart as string | null)).toBe(NOW);
      }
    });
    it('computes period end as +1 calendar month/year with end-of-month clamping', () => {
      expect(periodEndMs(Date.UTC(2026, 6, 23), 'month')).toBe(Date.UTC(2026, 7, 23));  // 7/23 → 8/23
      expect(periodEndMs(Date.UTC(2026, 11, 15), 'month')).toBe(Date.UTC(2027, 0, 15)); // year boundary
      expect(periodEndMs(Date.UTC(2027, 0, 31), 'month')).toBe(Date.UTC(2027, 1, 28));  // Jan 31 → Feb 28
      expect(periodEndMs(Date.UTC(2026, 6, 23), 'year')).toBe(Date.UTC(2027, 6, 23));
      expect(periodEndMs(Date.UTC(2028, 1, 29), 'year')).toBe(Date.UTC(2029, 1, 28));   // leap day → Feb 28
    });
    it('signing up on the 3rd renews on the 3rd, monthly and annually (the stated rule)', () => {
      const third = Date.UTC(2026, 10, 3);
      expect(periodEndMs(third, 'month')).toBe(Date.UTC(2026, 11, 3));
      expect(periodEndMs(third, 'year')).toBe(Date.UTC(2027, 10, 3));
    });
    it('an end-of-month signup RECOVERS instead of drifting backwards', () => {
      // Sign up 1/31. February clamps to the 28th. Without carrying the signup
      // day, March would be computed from 2/28 and the member would renew on the
      // 28th for good — while PaySimple, which maps day 31 to LastofMonth, would
      // bill 3/31. Our clock and the processor's must not disagree.
      const signupDay = 31;
      expect(periodEndMs(Date.UTC(2027, 0, 31), 'month', signupDay)).toBe(Date.UTC(2027, 1, 28));
      expect(periodEndMs(Date.UTC(2027, 1, 28), 'month', signupDay)).toBe(Date.UTC(2027, 2, 31));
      expect(periodEndMs(Date.UTC(2027, 2, 31), 'month', signupDay)).toBe(Date.UTC(2027, 3, 30));
      expect(periodEndMs(Date.UTC(2027, 3, 30), 'month', signupDay)).toBe(Date.UTC(2027, 4, 31));
    });
    it('the 30th behaves the same way through February', () => {
      const signupDay = 30;
      expect(periodEndMs(Date.UTC(2027, 0, 30), 'month', signupDay)).toBe(Date.UTC(2027, 1, 28));
      expect(periodEndMs(Date.UTC(2027, 1, 28), 'month', signupDay)).toBe(Date.UTC(2027, 2, 30));
    });
    it('ignores a nonsense anniversary day rather than throwing (boundary)', () => {
      for (const bad of [0, 32, -1, 1.5, NaN, undefined]) {
        expect(periodEndMs(Date.UTC(2026, 6, 23), 'month', bad as number))
          .toBe(Date.UTC(2026, 7, 23)); // falls back to the anchor's own day
      }
    });
    it('anniversaryDayOfMonth reads the signup day', () => {
      expect(anniversaryDayOfMonth(Date.UTC(2026, 10, 3))).toBe(3);
      expect(anniversaryDayOfMonth(Date.UTC(2027, 0, 31))).toBe(31);
    });
  });

  describe('getSubscription', () => {
    it('an Explorer with no plan needs a subscription', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription).toBeNull();
      expect(v.needs_subscription).toBe(true);
      expect(v.plans).toHaveLength(2);
    });

    it('an active plan reports next payment in N days', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'monthly', status: 'active', amount_cents: 19900, started_at: new Date(NOW), current_period_end: new Date(NOW + 20 * 864e5), cancel_reason: null },
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.status).toBe('active');
      expect(v.subscription?.next_payment?.in_days).toBe(20);
      expect(v.needs_subscription).toBe(false);
    });

    it('reports the class the payment counts toward (class_start)', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      (Cohort.findAll as jest.Mock).mockResolvedValue([
        { id: 'c-july', name: 'Cohort - July 2026', status: 'open', start_date: '2026-07-23' },
      ]);
      const v = await getSubscription('e1', NOW); // July 15 — class is still ahead
      expect(v.class_start).toEqual({
        cohort_id: 'c-july', cohort_name: 'Cohort - July 2026', start_date: '2026-07-23', is_future: true,
      });
    });

    it('reports available account credit (the $50 Open House deposit)', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      (AccountCredit.findAll as jest.Mock).mockResolvedValue([{ amount_cents: 5000 }]);
      const v = await getSubscription('e1', NOW);
      expect(v.available_credit_cents).toBe(5000);
    });

    it('a canceled plan retains access until the period end', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'annual', status: 'canceled', amount_cents: 178800, started_at: new Date(NOW), current_period_end: new Date(NOW + 100 * 864e5), cancel_reason: 'Too busy' },
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.canceled).toBe(true);
      expect(v.subscription?.access_until).not.toBeNull();
      expect(v.subscription?.next_payment).toBeNull();
    });

    /*
     * A paying student must never be rendered as unsubscribed or canceled because of
     * leftover checkout rows. Both shapes below were live on 2026-08-12 across 7
     * students: clicking checkout again after paying leaves a newer 'pending' row, and
     * retiring those duplicates as 'canceled' (what reconcileAppPayments does) then made
     * the newest row a canceled one. findAll is ordered created_at DESC, so index 0 is
     * newest.
     */
    const ACTIVE = {
      plan: 'monthly', status: 'active', amount_cents: 19900,
      started_at: new Date(NOW), current_period_end: new Date(NOW + 20 * 864e5), cancel_reason: null,
    };

    it('an ACTIVE plan wins over a NEWER abandoned pending checkout', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'monthly', status: 'pending', amount_cents: 19900, cancel_reason: null },
        ACTIVE,
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.status).toBe('active');
      expect(v.needs_subscription).toBe(false);
    });

    it('an ACTIVE plan wins over a NEWER canceled duplicate', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'monthly', status: 'canceled', amount_cents: 19900, cancel_reason: 'duplicate checkout submission (reconcile)' },
        ACTIVE,
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.status).toBe('active');
      expect(v.subscription?.canceled).toBe(false);
    });

    it('finds the ACTIVE plan even behind many newer checkout rows (no 5-row cap)', async () => {
      // One real student had 14 rows; a cap of 5 hid the active one entirely.
      const noise = Array.from({ length: 12 }, () => ({ plan: 'monthly', status: 'pending', amount_cents: 19900, cancel_reason: null }));
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([...noise, ACTIVE]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.status).toBe('active');
      // The query must not cap rows, or the active row falls outside the window.
      expect((Subscription.findAll as jest.Mock).mock.calls[0][0]).not.toHaveProperty('limit');
    });

    it('with NO active plan, a genuine cancellation is still reported as canceled', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'annual', status: 'canceled', amount_cents: 178800, started_at: new Date(NOW), current_period_end: new Date(NOW + 30 * 864e5), cancel_reason: 'Too busy' },
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.canceled).toBe(true);
    });

    it('ignores failed rows entirely, even when they are newest', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'monthly', status: 'failed', amount_cents: 19900, cancel_reason: null },
        ACTIVE,
      ]);
      const v = await getSubscription('e1', NOW);
      expect(v.subscription?.status).toBe('active');
    });
  });

  describe('startCheckout', () => {
    it('rejects an unknown plan', async () => {
      const r = await startCheckout('e1', 'weekly' as any, NOW);
      expect(r).toEqual({ ok: false, reason: 'unknown_plan' });
    });

    it('reports billing_unconfigured when PaySimple creds are missing', async () => {
      (env as any).paysimpleApiKey = '';
      const r = await startCheckout('e1', 'monthly', NOW);
      expect(r).toEqual({ ok: false, reason: 'billing_unconfigured' });
    });

    it('404s when the enrollment is gone', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(null);
      const r = await startCheckout('e1', 'monthly', NOW);
      expect(r).toEqual({ ok: false, reason: 'enrollment_not_found' });
    });

    it('creates a pending subscription and returns the payment link', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', phone: '5551234567' });
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});
      const r = await startCheckout('e1', 'annual', NOW);
      expect(r).toEqual({ ok: true, payment_link: 'https://pay.example/abc', plan: 'annual', amount: 1788, full_amount: 1788, applied_credit: 0, surcharge: 0 });
      const created = (Subscription.create as jest.Mock).mock.calls[0][0];
      expect(created.status).toBe('pending');
      expect(created.payment_ref).toMatch(/^SUB-e1-/);
      expect(created.amount_cents).toBe(178800);
      expect(created.applied_credit_cents).toBe(0);
      // Checkout requests the real plan amount (test mode reduces it to $0.01 on dev).
      expect((createPaymentLink as jest.Mock).mock.calls[0][0]).toMatchObject({ amount: 1788 });
    });

    it('applies an available $50 credit to the charge and records it on the pending sub', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X' });
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});
      (AccountCredit.findAll as jest.Mock).mockResolvedValue([{ id: 'cr1', amount_cents: 5000 }]); // $50 available
      const r = await startCheckout('e1', 'monthly', NOW);
      // $199 monthly − $50 credit = $149 charged today; recurring price unchanged.
      expect(r).toMatchObject({ ok: true, amount: 149, full_amount: 199, applied_credit: 50 });
      expect((createPaymentLink as jest.Mock).mock.calls[0][0].amount).toBe(149);
      const created = (Subscription.create as jest.Mock).mock.calls[0][0];
      expect(created.amount_cents).toBe(19900);        // full recurring price kept
      expect(created.applied_credit_cents).toBe(5000); // credit recorded for consumption on settle
    });

    // Dec 2026 transition offer (option 2): $105 contract release + $894 year = $999.
    it('transition offer: charges $999 once, keeps the full recurring price, records the $105', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ full_name: 'Ada Lovelace', email: 'ada@x.io' });
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/t' });
      (Subscription.create as jest.Mock).mockResolvedValue({});
      (AccountCredit.findAll as jest.Mock).mockResolvedValue([{ id: 'al1', amount_cents: 89400, reason: 'alumni_annual_2026' }]);
      mockTransitionTerms.mockResolvedValue({ surchargeCents: 10500 });
      const r = await startCheckout('e1', 'annual', NOW, { offer: 'transition' });
      expect(r).toMatchObject({ ok: true, amount: 999, full_amount: 1788, applied_credit: 894, surcharge: 105 });
      expect(mockTransitionTerms).toHaveBeenCalledWith({ id: 'e1', email: 'ada@x.io' }, 'annual', 'transition', NOW);
      expect((createPaymentLink as jest.Mock).mock.calls[0][0]).toMatchObject({ amount: 999, cohortName: 'Transition offer: Annual + contract release' });
      const created = (Subscription.create as jest.Mock).mock.calls[0][0];
      expect(created.amount_cents).toBe(178800);   // renewal stays the normal yearly price
      expect(created.applied_credit_cents).toBe(89400);
      expect(created.surcharge_cents).toBe(10500); // one time, this charge only
    });

    it('BREAK: transition terms without the alumni credit applied never charge $1,788 + $105', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ full_name: 'Ada Lovelace', email: 'ada@x.io' });
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/t' });
      (Subscription.create as jest.Mock).mockResolvedValue({});
      mockTransitionTerms.mockResolvedValue({ surchargeCents: 10500 }); // grant failed: no credit rows
      const r = await startCheckout('e1', 'annual', NOW, { offer: 'transition' });
      expect(r).toMatchObject({ ok: true, amount: 1788, surcharge: 0 });
      expect((Subscription.create as jest.Mock).mock.calls[0][0].surcharge_cents).toBe(0);
    });

    /*
     * PaySimple ignores its own `GET /v4/customer?email=` filter, so findOrCreateCustomer
     * can only ever create. Left unchecked that mints a duplicate customer per attempt —
     * Arinze Ohagwu's four tries on 2026-08-10 made four. Reuse what we already stored,
     * and mirror it onto the enrollment so the missed-webhook reconciler can see it.
     */
    it('reuses the customer id already on the enrollment instead of minting another', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', paysimple_customer_id: '777', update });
      (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 777, Email: 'ada@x.io' }); // verified hers
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true });
      expect(findOrCreateCustomer).not.toHaveBeenCalled();            // no duplicate minted
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('777');
      expect(update).not.toHaveBeenCalled();                          // already mirrored
    });

    it('reuses the customer id from a prior checkout when the enrollment has none', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update });
      (Subscription.findOne as jest.Mock).mockResolvedValue({ paysimple_customer_id: '888' });
      (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 888, Email: 'ada@x.io' }); // verified hers
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true });
      expect(findOrCreateCustomer).not.toHaveBeenCalled();
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('888');
      // Mirrored onto the enrollment so the reconciler's candidate scan can find it.
      expect(update).toHaveBeenCalledWith({ paysimple_customer_id: '888' });
    });

    /*
     * The contamination case, reproduced. Before the findCustomerByEmail guard landed,
     * customer 7095991 (Victor Oragwu, a 2016 bootcamp customer) was stored on four
     * different people's rows. Fixing the upstream lookup does not drain a cache that
     * is already poisoned, so a stored id must prove it belongs to this enrollment
     * before it is allowed anywhere near a payment link.
     */
    it('refuses a stored enrollment customer id that belongs to somebody else', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Shefat Rahman', email: 'shefatrahman03@gmail.com', company: 'X', paysimple_customer_id: '7095991', update });
      (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 7095991, Email: 'voragwu@gmail.com' }); // a stranger
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 43540425 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true });
      expect(findOrCreateCustomer).toHaveBeenCalled();
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('43540425');
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).not.toBe('7095991');
    });

    it('refuses a poisoned customer id inherited from a prior subscription row', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ikenna Nzeribe', email: 'nzeribeikenna@gmail.com', company: 'X', update });
      (Subscription.findOne as jest.Mock).mockResolvedValue({ paysimple_customer_id: '7095991' });
      (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 7095991, Email: 'voragwu@gmail.com' });
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 43540415 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      await startCheckout('e1', 'monthly', NOW);

      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('43540415');
      expect(update).toHaveBeenCalledWith({ paysimple_customer_id: '43540415' });
    });

    // Fail closed: an unverifiable id is not a usable id. A duplicate customer is a
    // bookkeeping annoyance; billing the wrong human is not.
    it('mints a fresh customer when the stored id cannot be verified against PaySimple', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', paysimple_customer_id: '777', update });
      (getCustomerByIdStrict as jest.Mock).mockResolvedValue(null); // PaySimple: no such customer (404)
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true });
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('42');
    });

    it('mirrors a NEWLY created customer id onto the enrollment', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update });
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      await startCheckout('e1', 'monthly', NOW);

      expect(update).toHaveBeenCalledWith({ paysimple_customer_id: '42' });
    });

    // The student's payment link is already valid at this point; bookkeeping must never
    // take the checkout down with it.
    it('still succeeds when mirroring the customer id onto the enrollment fails', async () => {
      const update = jest.fn().mockRejectedValue(new Error('db down'));
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update });
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true, payment_link: 'https://pay.example/abc' });
    });

    it('falls back to creating a customer when the prior-checkout lookup throws', async () => {
      const update = jest.fn();
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update });
      (Subscription.findOne as jest.Mock).mockRejectedValue(new Error('db down'));
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});

      const r = await startCheckout('e1', 'monthly', NOW);

      expect(r).toMatchObject({ ok: true });
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('42');
    });

    /*
     * 2026-12-03 Open House: PaySimple's Cloudflare blocked our server during the
     * offer window. A lookup failure used to read as "not this person's customer",
     * so every retry minted a duplicate, and the raw PaySimple body went to the browser.
     */
    describe('when PaySimple is unreachable', () => {
      const cfBlock = () => new PaySimpleError('PaySimple API error 403: <title>Attention Required! | Cloudflare</title> Sorry, you have been blocked', 'AuthError', 403);

      it('does not mint a customer when the stored-id check hits an outage, and says so plainly', async () => {
        const update = jest.fn();
        (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', paysimple_customer_id: '777', update });
        (getCustomerByIdStrict as jest.Mock).mockRejectedValue(cfBlock());

        const r = await startCheckout('e1', 'monthly', NOW);

        expect(r).toMatchObject({ ok: false, reason: 'payments_unavailable' });
        expect((r as any).message).toMatch(/taiwo@colaberry.com/);
        expect((r as any).message).not.toMatch(/Cloudflare|403|blocked/i);
        expect(findOrCreateCustomer).not.toHaveBeenCalled();
        expect(createPaymentLink).not.toHaveBeenCalled();
        expect(noteCheckoutOutage).toHaveBeenCalledTimes(1);
      });

      it('does not mint when the prior-subscription check hits an outage (the old non-fatal path)', async () => {
        const update = jest.fn();
        (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update });
        (Subscription.findOne as jest.Mock).mockResolvedValue({ paysimple_customer_id: '888' });
        (getCustomerByIdStrict as jest.Mock).mockRejectedValue(new PaySimpleError('PaySimple GET timed out', 'TimeoutError'));

        const r = await startCheckout('e1', 'monthly', NOW);

        expect(r).toMatchObject({ ok: false, reason: 'payments_unavailable' });
        expect(findOrCreateCustomer).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      });

      it('reports payments_unavailable when the payment-link call itself is blocked', async () => {
        (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update: jest.fn() });
        (Subscription.findOne as jest.Mock).mockResolvedValue(null);
        (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
        (createPaymentLink as jest.Mock).mockRejectedValue(cfBlock());

        const r = await startCheckout('e1', 'annual', NOW);

        expect(r).toMatchObject({ ok: false, reason: 'payments_unavailable' });
        expect(Subscription.create).not.toHaveBeenCalled();
      });

      /* 2026-12-04: two members failed to pay and staff could not tell who. */
      it('names the member in the outage alert when they started the checkout themselves', async () => {
        (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update: jest.fn() });
        (Subscription.findOne as jest.Mock).mockResolvedValue(null);
        (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
        (createPaymentLink as jest.Mock).mockRejectedValue(cfBlock());

        await startCheckout('e1', 'annual', NOW);

        expect(noteCheckoutOutage).toHaveBeenCalledWith(NOW, undefined, { enrollmentId: 'e1', name: 'Ada Lovelace', email: 'ada@x.io', plan: 'annual' });
      });

      it('sends NO member alert when a background job (renewal reminders) started the checkout', async () => {
        (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update: jest.fn() });
        (Subscription.findOne as jest.Mock).mockResolvedValue(null);
        (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
        (createPaymentLink as jest.Mock).mockRejectedValue(cfBlock());

        const r = await startCheckout('e1', 'annual', NOW, { trigger: 'system' });

        expect(r).toMatchObject({ ok: false, reason: 'payments_unavailable' });
        expect(noteCheckoutOutage).not.toHaveBeenCalled();
      });
    });

    it('never returns the upstream error body on an ordinary checkout failure', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X', update: jest.fn() });
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockRejectedValue(new PaySimpleError('PaySimple API error 400: {"Meta":{"Errors":{"ErrorMessages":[{"Message":"secret-ish detail"}]}}}', 'ValidationError', 400));

      const r = await startCheckout('e1', 'annual', NOW);

      expect(r).toMatchObject({ ok: false, reason: 'checkout_failed' });
      expect((r as any).message).not.toMatch(/secret-ish|Meta|400/);
      expect(noteCheckoutOutage).not.toHaveBeenCalled();
    });

    it('saves a freshly minted customer id BEFORE the payment link, so a retry reuses it', async () => {
      // A mutable enrollment row: update() really changes it, like the database would.
      const row: any = { id: 'e1', full_name: 'Ada Lovelace', email: 'ada@x.io', company: 'X' };
      row.update = jest.fn(async (patch: any) => Object.assign(row, patch));
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(row);
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      (findOrCreateCustomer as jest.Mock).mockResolvedValue({ Id: 42 });
      (createPaymentLink as jest.Mock).mockRejectedValueOnce(new Error('socket hang up'));

      const first = await startCheckout('e1', 'monthly', NOW);
      expect(first.ok).toBe(false);
      expect(row.paysimple_customer_id).toBe('42'); // persisted although the link failed

      (getCustomerByIdStrict as jest.Mock).mockResolvedValue({ Id: 42, Email: 'ada@x.io' });
      (createPaymentLink as jest.Mock).mockResolvedValue({ id: 'pl_1', payment_link: 'https://pay.example/abc' });
      (Subscription.create as jest.Mock).mockResolvedValue({});
      const second = await startCheckout('e1', 'monthly', NOW + 1000);

      expect(second).toMatchObject({ ok: true });
      expect(findOrCreateCustomer).toHaveBeenCalledTimes(1); // one customer across both attempts
      expect((Subscription.create as jest.Mock).mock.calls[0][0].paysimple_customer_id).toBe('42');
    });
  });

  describe('activateByRef', () => {
    it('returns null for an unknown ref', async () => {
      (Subscription.findOne as jest.Mock).mockResolvedValue(null);
      expect(await activateByRef('SUB-x-1', {}, NOW)).toBeNull();
    });

    it('is idempotent — an already-active subscription is not re-processed', async () => {
      const sub = { status: 'active', plan: 'monthly', update: jest.fn(), enrollment_id: 'e1' };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      await activateByRef('SUB-e1-1', { paymentId: 9 }, NOW);
      expect(sub.update).not.toHaveBeenCalled();
      expect(Enrollment.findByPk).not.toHaveBeenCalled();
    });

    it('transition offer paid: hands the row to the Taiwo alert on first activation only', async () => {
      const sub: any = { status: 'pending', plan: 'annual', enrollment_id: 'e1', payment_ref: 'SUB-e1-1', amount_cents: 178800, applied_credit_cents: 89400, surcharge_cents: 10500, paysimple_payment_id: null, update: jest.fn(async (p: any) => Object.assign(sub, p)) };
      const enrollment = { full_name: 'Ada Lovelace', email: 'ada@x.io', cohort_id: null, enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      await activateByRef('SUB-e1-1', { paymentId: 9, amount: 999 }, NOW);
      expect(mockAfterTransitionPaid).toHaveBeenCalledTimes(1);
      expect(mockAfterTransitionPaid).toHaveBeenCalledWith(sub, enrollment, 999);
      // A duplicate webhook finds the row active and never re-alerts.
      await activateByRef('SUB-e1-1', { paymentId: 9, amount: 999 }, NOW);
      expect(mockAfterTransitionPaid).toHaveBeenCalledTimes(1);
    });

    it('activates + grants the Explorer a paid seat on first payment, origin intact', async () => {
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: null, enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findAll as jest.Mock).mockResolvedValue([{ id: 'c-july', name: 'July 2026', status: 'open' }]);
      await activateByRef('SUB-e1-1', { paymentId: 9, amount: 199 }, NOW);

      const subUpdate = sub.update.mock.calls[0][0];
      expect(subUpdate.status).toBe('active');
      // No class start date on the cohort → anchored on payment time, +1 calendar month.
      expect(subUpdate.started_at.getTime()).toBe(NOW);
      expect(subUpdate.current_period_end.getTime()).toBe(Date.UTC(2026, 7, 15, 12));
      const enrUpdate = enrollment.update.mock.calls[0][0];
      expect(enrUpdate.tier).toBe('member');
      expect(enrUpdate.payment_status).toBe('paid');
      expect(enrUpdate.cohort_id).toBe('c-july');
      // C10.17 Phase 2: `enrollment_type: 'standard'` was asserted here, commented "drops
      // the Week-0 gate". The gate now keys on payment, not origin, so this activation
      // leaves the row's origin intact: the student still arrived as an Explorer, and now
      // they have paid. Both facts survive, which is the entire change.
      expect(enrUpdate).not.toHaveProperty('enrollment_type');
    });

    it('retires any lingering Explorer duplicate on activation (regression: this self-serve path never did before 2026-07-31)', async () => {
      // Root cause found live 2026-07-31: the legacy CB- payment path always
      // retired a paying student's free Explorer duplicate on confirmation,
      // but this self-serve checkout path funneled through grantMembership
      // without ever doing the same thing -- a real reason 8+ students ended
      // up with an active duplicate shadowing their real, newly-paid account.
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { id: 'e1', email: 'sonya@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);

      await activateByRef('SUB-e1-1', { paymentId: 9, amount: 199 }, NOW);

      expect(mockRetireExplorer).toHaveBeenCalledWith('sonya@example.com', 'e1');
    });

    it('supersedes the earlier active paid row on a link renewal (regression: 3 members carried two active rows on 2026-09-17)', async () => {
      const sub = { id: 's-new', status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const stale = { id: 's-old', status: 'active', plan: 'monthly', enrollment_id: 'e1', paysimple_schedule_id: null, update: jest.fn() };
      const comp = { id: 's-comp', status: 'active', plan: 'comp', enrollment_id: 'e1', paysimple_schedule_id: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Subscription.findAll as jest.Mock).mockResolvedValue([stale, comp]);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'b@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() });

      await activateByRef('SUB-e1-2', { paymentId: 10, amount: 199 }, NOW);

      // The query is scoped to this enrollment's OTHER active rows.
      const where = (Subscription.findAll as jest.Mock).mock.calls.at(-1)[0].where;
      expect(where.enrollment_id).toBe('e1');
      expect(where.status).toBe('active');
      const staleUpdate = stale.update.mock.calls[0][0];
      expect(staleUpdate.status).toBe('canceled');
      expect(staleUpdate.cancel_reason).toBe('superseded_by_renewal:s-new');
      expect(staleUpdate.canceled_at.getTime()).toBe(NOW);
      // A comp seat is not a paid seat and is left alone.
      expect(comp.update).not.toHaveBeenCalled();
    });

    /**
     * THIS TEST USED TO ASSERT THE OPPOSITE, and it was wrong in a way worth recording.
     *
     * It was called "never supersedes a row that carries a live gateway schedule (would
     * orphan the schedule); logs it instead", and it asserted `scheduled.update` was NOT
     * called. The danger it was protecting against is real — cancelling our row while
     * PaySimple still holds the schedule means the member keeps being charged after we
     * stop counting them. But "logs it instead" was a console.warn on a server nobody
     * tails, and what it left behind was permanent: two active rows for one member, both
     * counted as revenue, with no end state that ever resolved.
     *
     * Found live 2026-11-16: enrollment acda8718 held two active monthly rows, and
     * 78f2c3e3's scheduled row was closed BY HAND on 2026-11-06, six weeks after its term
     * ended, reason "Expired duplicate row holding schedule 45119…". A person was doing
     * this code's job on a delay measured in weeks.
     *
     * The schedule is now taken down first, and the row superseded only once the gateway
     * has confirmed. The old assertion survives as the next test, where suspension FAILS:
     * that is the case the skip was really for.
     */
    it('suspends the gateway schedule, then supersedes the row it belonged to', async () => {
      const sub = { id: 's-new', status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const scheduled = { id: 's-sched', status: 'active', plan: 'monthly', enrollment_id: 'e1', paysimple_schedule_id: '4511911', update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Subscription.findAll as jest.Mock).mockResolvedValue([scheduled]);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'r@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() });
      mockSuspendSchedule.mockResolvedValue({ suspended: true });

      await activateByRef('SUB-e1-2', { paymentId: 10, amount: 199 }, NOW);

      // The gateway is dealt with BEFORE our row, never after: the reverse order would
      // leave a live schedule behind a canceled subscription if the second step threw.
      expect(mockSuspendSchedule).toHaveBeenCalledWith('s-sched', '4511911');
      const staleUpdate = scheduled.update.mock.calls[0][0];
      expect(staleUpdate.status).toBe('canceled');
      expect(staleUpdate.cancel_reason).toBe('superseded_by_renewal:s-new');
    });

    it('leaves the row active when the schedule will not suspend, because an orphaned schedule takes money', async () => {
      const sub = { id: 's-new', status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const scheduled = { id: 's-sched', status: 'active', plan: 'monthly', enrollment_id: 'e1', paysimple_schedule_id: '4511911', update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Subscription.findAll as jest.Mock).mockResolvedValue([scheduled]);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'r@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() });
      mockSuspendSchedule.mockResolvedValue({ suspended: false, error: 'PaySimple 503' });
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});

      await activateByRef('SUB-e1-2', { paymentId: 10, amount: 199 }, NOW);

      // Of the two bad outcomes, this keeps the one that does not take someone's money:
      // a double-counted member is a reporting error, an orphaned schedule is a charge.
      expect(scheduled.update).not.toHaveBeenCalled();
      // At console.error, not warn, and it says the consequence rather than only the fact.
      const logged = error.mock.calls.map((c) => String(c[0])).join(' ');
      expect(logged).toContain('schedule 4511911');
      expect(logged).toContain('PaySimple 503');
      expect(logged).toContain('double-counted');
      error.mockRestore();
    });

    it('still activates the member when suspending the schedule throws', async () => {
      // The supersede scan is bookkeeping wrapped in try/catch for a reason: the payment
      // has already cleared. An upstream failure here must never leave a paid member pending.
      const sub = { id: 's-new', status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const scheduled = { id: 's-sched', status: 'active', plan: 'monthly', enrollment_id: 'e1', paysimple_schedule_id: '4511911', update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Subscription.findAll as jest.Mock).mockResolvedValue([scheduled]);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'r@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() });
      mockSuspendSchedule.mockRejectedValue(new Error('socket hang up'));
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});

      await expect(activateByRef('SUB-e1-2', { paymentId: 10, amount: 199 }, NOW)).resolves.toBe(sub);

      expect(sub.update.mock.calls[0][0].status).toBe('active');
      error.mockRestore();
    });

    it('does not fail activation when the supersede scan errors or returns nothing usable (best-effort, non-blocking)', async () => {
      const sub = { id: 's-new', status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ id: 'e1', email: 'x@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() });
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});

      (Subscription.findAll as jest.Mock).mockResolvedValueOnce(undefined); // a bare mock, or a driver returning nothing
      await expect(activateByRef('SUB-e1-2', { paymentId: 10, amount: 199 }, NOW)).resolves.toBeTruthy();
      expect(sub.update).toHaveBeenCalled();

      (Subscription.findAll as jest.Mock).mockRejectedValueOnce(new Error('db hiccup'));
      const sub2 = { ...sub, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub2);
      await expect(activateByRef('SUB-e1-3', { paymentId: 11, amount: 199 }, NOW)).resolves.toBeTruthy();
      expect(sub2.update).toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('supersede scan failed'), 'db hiccup');
      error.mockRestore();
    });

    it('does not fail activation when the Explorer retirement lookup errors (best-effort, non-blocking)', async () => {
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { id: 'e1', email: 'sonya@example.com', cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      mockRetireExplorer.mockRejectedValue(new Error('db hiccup'));

      await expect(activateByRef('SUB-e1-1', { paymentId: 9, amount: 199 }, NOW)).resolves.toBeTruthy();
      expect(sub.update).toHaveBeenCalled(); // the real activation still completed
    });

    it('consumes the applied account credit when the payment settles', async () => {
      const sub = { id: 'sub1', status: 'pending', plan: 'monthly', enrollment_id: 'e1', applied_credit_cents: 5000, paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
      // consume: idempotency guard finds none applied, then one $50 row available.
      (AccountCredit.findAll as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'cr1', amount_cents: 5000 }]);
      await activateByRef('SUB-e1-1', { amount: 149 }, NOW);
      const [vals, opts] = (AccountCredit.update as jest.Mock).mock.calls[0];
      expect(vals.status).toBe('applied');
      expect(vals.applied_subscription_id).toBe('sub1');
      expect(opts.where).toEqual({ id: ['cr1'] });
    });

    it('keeps an existing cohort assignment when no batch matches the payment month', async () => {
      const sub = { status: 'pending', plan: 'annual', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'existing', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      await activateByRef('SUB-e1-1', {}, NOW);
      expect(enrollment.update.mock.calls[0][0].cohort_id).toBe('existing');
      // C10.13 replaced "activation never looks for a cohort" with "it looks, and changes
      // nothing unless the payment month has a batch". So the lookup is now expected, and
      // the `Cohort.findAll -> []` default of this suite IS the no-batch-for-this-month
      // case: the assignment has to survive it. This assertion used to read
      // `.not.toHaveBeenCalled()`, which pinned the old rule.
      expect(Cohort.findAll).toHaveBeenCalledTimes(1);
    });

    it('moves the payer into the batch for the month the money arrived (C10.13)', async () => {
      // Ali, 6 Nov 2026: "when a user signs up and pays for a membership, they should
      // automatically be moved into the cohort for that month." NOW is 15 July 2026, so
      // the July batch is the answer and the June one they were sitting in is not.
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-june', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findAll as jest.Mock).mockResolvedValue([
        { id: 'c-june', name: 'Cohort - June 2026', cohort_type: 'accelerator', status: 'closed' },
        { id: 'c-july', name: 'Cohort - July 2026', cohort_type: 'accelerator', status: 'open' },
      ]);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-june', name: 'Cohort - June 2026', cohort_type: 'accelerator' });
      await activateByRef('SUB-e1-1', {}, NOW);
      expect(enrollment.update.mock.calls[0][0].cohort_id).toBe('c-july');
    });

    it('anchors the period on the SIGNUP date even when the class starts later (pay 7/20 → 8/20)', async () => {
      // Rolling enrollment, 2026-10-30: the anniversary is the day they signed up.
      // This used to return July 23, the class start, so that paying early cost no
      // days. With registrations arriving all month there is no shared start date
      // to wait for, and the old rule made the answer depend on which cohort the
      // enrollment landed in.
      const payTime = Date.UTC(2026, 6, 20, 15); // July 20, class starts July 23
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
      await activateByRef('SUB-e1-1', { amount: 199 }, payTime);

      const subUpdate = sub.update.mock.calls[0][0];
      expect(subUpdate.started_at.getTime()).toBe(payTime);                           // pay day, not class day
      expect(subUpdate.current_period_end.getTime()).toBe(Date.UTC(2026, 7, 20, 15)); // 8/20, not 8/23
      // The enrollment still records the real payment date.
      expect(enrollment.update.mock.calls[0][0].enrolled_at.getTime()).toBe(payTime);
    });

    it('anchors on payment time when the class has already started', async () => {
      const payTime = Date.UTC(2026, 7, 1, 10); // Aug 1, class started July 23
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
      await activateByRef('SUB-e1-1', {}, payTime);

      const subUpdate = sub.update.mock.calls[0][0];
      expect(subUpdate.started_at.getTime()).toBe(payTime);
      expect(subUpdate.current_period_end.getTime()).toBe(Date.UTC(2026, 8, 1, 10));
    });

    // Regression: the 2026-08-12 webhook-backlog repair started 13 live members'
    // billing clocks on the repair date instead of on their payment, handing out
    // 202 unbilled days (~$1,300) and pushing every future renewal later by the
    // same gap. Activation must anchor on when the money arrived, never on when
    // the recovery code happened to run.
    it('anchors on the PAYMENT date, not the activation date, when a missed webhook is repaired weeks later', async () => {
      const paidAt = Date.UTC(2026, 6, 29, 14);   // paid July 29
      const repairedAt = Date.UTC(2026, 7, 12, 20); // recovered August 12
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
      await activateByRef('SUB-e1-1', { amount: 199, paidAt: new Date(paidAt).toISOString() }, repairedAt);

      const subUpdate = sub.update.mock.calls[0][0];
      expect(subUpdate.started_at.getTime()).toBe(paidAt);                            // July 29, NOT August 12
      expect(subUpdate.current_period_end.getTime()).toBe(Date.UTC(2026, 7, 29, 14)); // due Aug 29, NOT Sep 12
    });

    it('a late repair of an early payment still anchors on the PAYMENT date', async () => {
      // Both rules that could move this anchor are now off: the class start no
      // longer pulls it forward, and the repair clock must never pull it back.
      const paidAt = Date.UTC(2026, 6, 21, 9);    // paid July 21, before class
      const repairedAt = Date.UTC(2026, 7, 12, 20);
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
      await activateByRef('SUB-e1-1', { amount: 199, paidAt }, repairedAt);

      const subUpdate = sub.update.mock.calls[0][0];
      expect(subUpdate.started_at.getTime()).toBe(paidAt);                           // July 21
      expect(subUpdate.current_period_end.getTime()).toBe(Date.UTC(2026, 7, 21, 9)); // Aug 21
    });

    it('falls back to the activation clock when paidAt is absent or unparseable', async () => {
      const activatedAt = Date.UTC(2026, 7, 1, 10);
      for (const paidAt of [undefined, 'not-a-date']) {
        const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
        const enrollment = { cohort_id: 'c-july', enrolled_at: null, update: jest.fn() };
        (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
        (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
        (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-july', name: 'Cohort - July 2026', start_date: '2026-07-23' });
        await activateByRef('SUB-e1-1', { amount: 199, paidAt } as any, activatedAt);

        expect(sub.update.mock.calls[0][0].started_at.getTime()).toBe(activatedAt);
      }
    });

    it('reroutes a paying Explorer out of the Explorer bucket into the paid cohort', async () => {
      const sub = { status: 'pending', plan: 'monthly', enrollment_id: 'e1', paysimple_payment_id: null, update: jest.fn() };
      const enrollment = { cohort_id: 'c-explorer', enrolled_at: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(sub);
      (Enrollment.findByPk as jest.Mock).mockResolvedValue(enrollment);
      (Cohort.findByPk as jest.Mock).mockResolvedValue({ id: 'c-explorer', name: 'Explorer — Prospects', start_date: '2026-05-01' });
      (Cohort.findAll as jest.Mock).mockResolvedValue([{ id: 'c-july', name: 'Cohort - July 2026', status: 'open', start_date: '2026-07-23' }]);
      await activateByRef('SUB-e1-1', {}, NOW); // July 15

      expect(enrollment.update.mock.calls[0][0].cohort_id).toBe('c-july'); // not the Explorer bucket
      // The rerouting still matters for access. The billing anchor no longer
      // follows it: under rolling enrollment it is the signup date, so moving a
      // member between cohorts can no longer move their renewal date.
      expect(sub.update.mock.calls[0][0].started_at.getTime()).toBe(NOW);
      expect(sub.update.mock.calls[0][0].current_period_end.getTime()).toBe(Date.UTC(2026, 7, 15, 12));
    });
  });

  describe('confirmCheckout', () => {
    afterEach(() => { delete process.env.SUBSCRIPTION_ALLOW_RETURN_ACTIVATE; });

    it('reports active without re-activating when already active', async () => {
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'standard' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([
        { plan: 'annual', status: 'active', amount_cents: 180, started_at: new Date(NOW), current_period_end: new Date(NOW + 300 * 864e5), cancel_reason: null },
      ]);
      const r = await confirmCheckout('e1', NOW);
      expect(r.activated).toBe(false);
      expect(r.view.subscription?.status).toBe('active');
    });

    it('does NOT activate a pending sub when the dev flag is off (prod relies on the webhook)', async () => {
      delete process.env.SUBSCRIPTION_ALLOW_RETURN_ACTIVATE;
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]); // nothing active
      const pending = { status: 'pending', created_at: new Date(NOW), payment_ref: 'SUB-x', update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(pending);
      const r = await confirmCheckout('e1', NOW);
      expect(r.activated).toBe(false);
      expect(pending.update).not.toHaveBeenCalled();
    });

    it('activates the recent pending sub when the dev flag is on', async () => {
      process.env.SUBSCRIPTION_ALLOW_RETURN_ACTIVATE = 'true';
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer', cohort_id: 'c', enrolled_at: null, update: jest.fn() });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]); // currentSubscription: none active
      const pending = { status: 'pending', plan: 'annual', enrollment_id: 'e1', created_at: new Date(NOW), payment_ref: 'SUB-x', paysimple_payment_id: null, update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(pending);
      const r = await confirmCheckout('e1', NOW);
      expect(r.activated).toBe(true);
      expect(pending.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
    });

    it('ignores a stale pending sub (older than the window) even with the flag on', async () => {
      process.env.SUBSCRIPTION_ALLOW_RETURN_ACTIVATE = 'true';
      (Enrollment.findByPk as jest.Mock).mockResolvedValue({ enrollment_type: 'explorer' });
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      const stale = { status: 'pending', created_at: new Date(NOW - 60 * 60 * 1000), payment_ref: 'SUB-x', update: jest.fn() };
      (Subscription.findOne as jest.Mock).mockResolvedValue(stale);
      const r = await confirmCheckout('e1', NOW);
      expect(r.activated).toBe(false);
      expect(stale.update).not.toHaveBeenCalled();
    });
  });

  describe('cancelSubscription', () => {
    it('errors when there is no active subscription', async () => {
      (Subscription.findAll as jest.Mock).mockResolvedValue([]);
      const r = await cancelSubscription('e1', 'Too pricey', NOW);
      expect(r).toEqual({ ok: false, reason: 'no_active_subscription' });
    });

    it('cancels the active subscription and records the reason', async () => {
      const sub = { status: 'active', current_period_end: new Date(NOW + 10 * 864e5), update: jest.fn() };
      (Subscription.findAll as jest.Mock).mockResolvedValue([sub]);
      const r = await cancelSubscription('e1', 'Switching tools', NOW);
      expect(r.ok).toBe(true);
      const upd = sub.update.mock.calls[0][0];
      expect(upd.status).toBe('canceled');
      expect(upd.cancel_reason).toBe('Switching tools');
    });
  });
});
