import { Op } from 'sequelize';

/* ------------------------------------------------------------------ */
/*  Dashboard / Daily Admin Digest KPI rules                            */
/*                                                                     */
/*  What `cohortService.getDashboardStats` is allowed to count. Kept    */
/*  pure and separate so each rule is testable without a database.     */
/*                                                                     */
/*  Background (2026-11-30): the digest's Revenue and Seats Remaining   */
/*  tiles were both inflated:                                           */
/*   - Revenue summed EVERY 'available' account credit. Only the $50    */
/*     Open House deposit is counted; alumni, scholarship and flash     */
/*     credits are discounts we GIVE, so each                           */
/*     alumni credit granted from 2026-11-20 raised "revenue".          */
/*   - Seats summed every open cohort, including the Explorer and        */
/*     internship containers, whose max_seats are placeholders.          */
/* ------------------------------------------------------------------ */

/**
 * The only account-credit reason counted as cash here. Some other reasons (cohort moves, a
 * postponement, a monthly payment put toward an annual plan) may carry money already paid;
 * that has not been traced, so they are left out rather than assumed to be discounts. Must equal
 * `OPEN_HOUSE_CREDIT_REASON` in openHouseCreditService.ts (asserted by a drift test; not
 * imported, because that module pulls in subscriptionService and its model graph).
 * Same scope as revenuePaymentsService's deposit query, so the dashboard KPI and the admin
 * Revenue page reconcile.
 */
export const REVENUE_CREDIT_REASON = 'open_house_deposit';

/** Unspent Open House deposits: cash collected that is not yet folded into a membership. */
export const REVENUE_DEPOSIT_WHERE = {
  status: 'available',
  reason: REVENUE_CREDIT_REASON,
} as const;

/** Paid membership rows whose amount_paid is summed as revenue (withdrawn duplicates excluded). */
export const PAID_MEMBERSHIP_WHERE = {
  payment_status: 'paid',
  status: 'active',
} as const;

/**
 * Enrollments that actually paid money. `payment_status = 'paid'` alone also matches comp
 * grants (grantMembership marks them paid at $0), so this adds amount_paid > 0. It means a
 * payment is on record, NOT that the paid period is still running: for that, and for cash
 * across renewals and refunds, see digestCashService.
 */
// Explicitly typed: the inferred type names sequelize's internal `OpTypes.gt`, which CI's
// declaration emit cannot name (TS4023).
export interface PayingEnrollmentWhere {
  readonly payment_status: 'paid';
  readonly status: 'active';
  readonly amount_paid: Readonly<Record<symbol, number>>;
}

export const PAYING_ENROLLMENT_WHERE: PayingEnrollmentWhere = {
  ...PAID_MEMBERSHIP_WHERE,
  amount_paid: { [Op.gt]: 0 },
};

/**
 * Cohort types that are real classes with a seat limit. Everything else is a container
 * (explorer prospects, ai_internship, business workspaces, sponsor pools) whose max_seats
 * is a placeholder like 100000 or 9999. A null type is a legacy class row (the column
 * default is 'accelerator').
 */
export const SEAT_COUNTED_COHORT_TYPES: readonly string[] = ['accelerator', 'standard'];

export function isSeatCountedCohort(cohortType: string | null | undefined): boolean {
  return cohortType == null || SEAT_COUNTED_COHORT_TYPES.includes(cohortType);
}

export interface SeatCohort {
  status: string;
  cohort_type?: string | null;
  max_seats: number;
  seats_taken: number;
}

/**
 * Seats left across open, real classes. An overbooked class contributes 0 rather than a
 * negative number, so one full class cannot hide another class's open seats.
 */
export function sumSeatsRemaining(cohorts: readonly SeatCohort[]): number {
  return cohorts
    .filter((c) => c.status === 'open' && isSeatCountedCohort(c.cohort_type))
    .reduce((sum, c) => sum + Math.max(0, (Number(c.max_seats) || 0) - (Number(c.seats_taken) || 0)), 0);
}
