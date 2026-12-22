/**
 * The bulk reads behind each live trigger (AO5.1), all from this platform's own database (app.colaberry is the system
 * of record for enrollment; the subscription rows mirror PaySimple). READ ONLY: SELECTs with bound replacements, never
 * an interpolated value. Each result is typed at the call site (CLAUDE.md: raw SQL only where no model read fits a
 * cross-table aggregate). Deliberately no enrollment_type or tier: "paid" is payment_status or a paying subscription,
 * so these reads do not branch on the free account (FREE_ACCOUNT_CONSUMERS.md stays as it is).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

/** A row cap per trigger: an alert queue of thousands is a data problem to fix, not a queue to work. */
export const ROW_CAP = 500;

export interface PaidNotActivatedRow { id: string; full_name: string; portal_enabled: boolean | null; has_cohort: boolean }
/** Paid (payment_status) and active, between `since` and `cutoff` (a day ago), access already due, but the portal is
 *  off or no cohort placed. Older ones are a records clean-up, not a daily queue item (23 of 37 in production were
 *  3 to 12 months old on 2026-11-29). */
export function readPaidNotActivated(today: string, since: Date, cutoff: Date): Promise<PaidNotActivatedRow[]> {
  return select<PaidNotActivatedRow>(`
    SELECT e.id, e.full_name, e.portal_enabled, (e.cohort_id IS NOT NULL) AS has_cohort
      FROM enrollments e
     WHERE e.payment_status = 'paid' AND e.status = 'active'
       AND (e.portal_enabled IS NOT TRUE OR e.cohort_id IS NULL)
       AND (e.access_starts_at IS NULL OR e.access_starts_at <= :today)
       AND COALESCE(e.enrolled_at, e.created_at) <= :cutoff AND COALESCE(e.enrolled_at, e.created_at) >= :since
     ORDER BY COALESCE(e.enrolled_at, e.created_at) ASC
     LIMIT ${ROW_CAP}`, { today, since, cutoff });
}

export interface UnpaidCountRow { n: number; oldest: Date | string | null }
/** Registrations in the window that are not paid and have no paying (active or past-due) subscription. */
export async function readRegisteredUnpaid(since: Date): Promise<UnpaidCountRow> {
  const [row] = await select<UnpaidCountRow>(`
    SELECT COUNT(*)::int AS n, MIN(e.created_at) AS oldest
      FROM enrollments e
     WHERE e.payment_status <> 'paid' AND e.status = 'active' AND e.created_at >= :since
       AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.status IN ('active', 'past_due'))`, { since });
  return row ?? { n: 0, oldest: null };
}

export interface PaymentFailureRow { id: string; full_name: string; plan: string | null; source: 'subscription' | 'enrollment' }
/** A recurring payment PaySimple marked past due (mirrored on the subscription), or an enrollment payment that failed. */
export function readPaymentFailures(): Promise<PaymentFailureRow[]> {
  return select<PaymentFailureRow>(`
    SELECT e.id, e.full_name, s.plan, 'subscription' AS source
      FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id
     WHERE s.status = 'past_due' AND e.status = 'active'
    UNION ALL
    SELECT e.id, e.full_name, NULL AS plan, 'enrollment' AS source
      FROM enrollments e
     WHERE e.payment_status = 'failed' AND e.status = 'active'
     LIMIT ${ROW_CAP}`, {});
}

export interface ActivityRow { id: string; full_name: string; since: Date | string; last_card: Date | string | null }
/** Paid, active students with portal access who enrolled before the cutoff, with the time of their latest COMPLETED
 *  lesson card. Only a completed card counts as activity (Taiwo, 2026-12-22, on the Task 1 request ticket): opening a
 *  card or visiting a page does not, so a student who browses without finishing anything still surfaces. */
export const ACTIVITY_SQL = `
    SELECT e.id, e.full_name, COALESCE(e.enrolled_at, e.created_at) AS since,
           (SELECT MAX(COALESCE(p.completed_at, p.updated_at)) FROM timeline_card_progress p
             WHERE p.enrollment_id = e.id AND p.status = 'completed') AS last_card
      FROM enrollments e
     WHERE e.payment_status = 'paid' AND e.status = 'active' AND e.portal_enabled IS TRUE
       AND COALESCE(e.enrolled_at, e.created_at) <= :cutoff
     ORDER BY e.id
     LIMIT ${ROW_CAP * 4}`;
export function readActivity(cutoff: Date): Promise<ActivityRow[]> {
  return select<ActivityRow>(ACTIVITY_SQL, { cutoff });
}

export interface RenewalRow { id: string; full_name: string; plan: string; current_period_end: Date | string; autopay: boolean }
/** Active annual or monthly subscriptions whose period ends between now and the horizon. */
export function readRenewals(now: Date, horizon: Date): Promise<RenewalRow[]> {
  return select<RenewalRow>(`
    SELECT e.id, e.full_name, s.plan, s.current_period_end, (s.paysimple_schedule_id IS NOT NULL) AS autopay
      FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id
     WHERE s.status = 'active' AND s.plan IN ('annual', 'monthly')
       AND s.current_period_end >= :now AND s.current_period_end <= :horizon
     ORDER BY s.current_period_end ASC
     LIMIT ${ROW_CAP}`, { now, horizon });
}
