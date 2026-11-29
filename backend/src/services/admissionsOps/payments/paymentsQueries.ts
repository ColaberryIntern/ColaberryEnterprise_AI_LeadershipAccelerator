/**
 * The Payments screen's reads (AO6.3), from this platform's database. READ ONLY: SELECTs with bound replacements, typed
 * at the call site. No card or bank detail is ever selected (no card number, expiry, account or routing number): names,
 * plans, statuses, dates and the PaySimple schedule id only. Registered as a READER in writerPairTripwires.test.ts.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

/** Enrollments PaySimple actually charged in the window: a non-comp subscription paid through PaySimple, or a live
 *  PaySimple payment on the enrollment itself (members pay through their subscription; production 2026-11-29: 18 + 1 of
 *  45 marked paid). Comps, TFC, sponsor and hand-marked payments are NOT PaySimple charges, so they are not on this side;
 *  marked_paid gives the whole book's count for context. Then how many of the charged have portal access, the exact
 *  number without, and up to 20 of them. */
const IN_WINDOW = `e.payment_status = 'paid' AND e.status::text <> 'withdrawn' AND COALESCE(e.enrolled_at, e.created_at) >= :since`;
const PAYSIMPLE_PAID = `${IN_WINDOW} AND (EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.plan <> 'comp' AND s.paysimple_payment_id IS NOT NULL)
       OR (e.paysimple_payment_id IS NOT NULL AND e.payment_mode = 'live'))`;
export interface PaidActivatedRow { paid: number; activated: number; marked_paid: number; not_activated_count: number; not_activated: Array<{ id: string; full_name: string | null }> }
export async function readPaidVsActivated(since: Date): Promise<PaidActivatedRow> {
  const [counts] = await select<{ paid: number; activated: number; marked_paid: number }>(`
    SELECT COUNT(*) FILTER (WHERE ${PAYSIMPLE_PAID.replace(IN_WINDOW + ' AND ', '')})::int AS paid,
           COUNT(*) FILTER (WHERE e.portal_enabled IS TRUE AND ${PAYSIMPLE_PAID.replace(IN_WINDOW + ' AND ', '')})::int AS activated,
           COUNT(*)::int AS marked_paid
      FROM enrollments e WHERE ${IN_WINDOW}`, { since });
  const missing = await select<{ id: string; full_name: string | null }>(`
    SELECT e.id, e.full_name FROM enrollments e
     WHERE ${PAYSIMPLE_PAID} AND e.portal_enabled IS NOT TRUE
     ORDER BY COALESCE(e.enrolled_at, e.created_at) ASC LIMIT 20`, { since });
  const paid = counts?.paid ?? 0;
  const activated = counts?.activated ?? 0;
  return { paid, activated, marked_paid: counts?.marked_paid ?? 0, not_activated_count: paid - activated, not_activated: missing };
}

/** Memberships our book says are on a live PaySimple schedule (active or past due, annual or monthly). */
export interface BookScheduleRow { schedule_id: string; enrollment_id: string; full_name: string | null; plan: string }
export function readBookSchedules(): Promise<BookScheduleRow[]> {
  return select<BookScheduleRow>(`
    SELECT s.paysimple_schedule_id AS schedule_id, s.enrollment_id, e.full_name, s.plan
      FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id
     WHERE s.plan IN ('annual', 'monthly') AND s.status IN ('active', 'past_due') AND s.paysimple_schedule_id IS NOT NULL
     LIMIT 2000`, {});
}

/** Failed recurring payments: a past-due membership (PaySimple's failure mirrored on the subscription) with what happened. */
export interface FailureRow { enrollment_id: string; full_name: string | null; plan: string; reason: string | null; last_attempt: Date | string }
export function readFailures(): Promise<FailureRow[]> {
  return select<FailureRow>(`
    SELECT s.enrollment_id, e.full_name, s.plan, s.cancel_reason AS reason, s.updated_at AS last_attempt
      FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id
     WHERE s.status = 'past_due' AND e.status::text <> 'withdrawn'
     ORDER BY s.updated_at DESC LIMIT 200`, {});
}

/** Paying accounts by plan: memberships (comps excluded), and paid enrollments with no paying membership. */
export interface PlanRow { plan: string; n: number }
export function readPlanMix(): Promise<PlanRow[]> {
  return select<PlanRow>(`
    SELECT plan, COUNT(*)::int AS n FROM (
      SELECT DISTINCT ON (s.enrollment_id) s.enrollment_id, s.plan FROM subscriptions s
       WHERE s.plan IN ('annual', 'monthly') AND s.status IN ('active', 'past_due') ORDER BY s.enrollment_id, s.started_at DESC
    ) m GROUP BY plan
    UNION ALL
    SELECT 'other_paid' AS plan, COUNT(*)::int AS n FROM enrollments e
     WHERE e.payment_status = 'paid' AND e.status::text = 'active' AND COALESCE(e.amount_paid, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.plan IN ('annual', 'monthly', 'comp') AND s.status IN ('active', 'past_due'))`, {});
}
