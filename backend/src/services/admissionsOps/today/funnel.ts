/**
 * The four counts behind the target (AO5.2), for one period, from this platform's database. Each is its OWN query
 * over the enrollments in the period, never derived from another:
 *   registrations   enrollments created in the period
 *   confirmed paid  enrollments that paid in the period: payment_status 'paid' with the enrollment date in the period,
 *                   or a paying (active or past-due, non-comp, PaySimple-paid) subscription started in the period
 *   activated       of those paid, portal access on
 *   engaged         of those activated, card progress or page activity in the last 7 days
 * The period runs from Central midnight on its first day to Central midnight after its last (America/Chicago), not the
 * database's own timezone. READ ONLY, bound replacements, typed at the call site. No enrollment_type or tier.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

export interface FunnelCounts { registrations: number; confirmed_paid: number; activated: number; engaged: number }

export async function readFunnel(startsOn: string, endsOn: string, now: Date): Promise<FunnelCounts> {
  const [row] = await sequelize.query<FunnelCounts>(`
    WITH period AS (SELECT (CAST(:startsOn AS date)::timestamp AT TIME ZONE 'America/Chicago') AS s,
                           ((CAST(:endsOn AS date) + 1)::timestamp AT TIME ZONE 'America/Chicago') AS e),
    paid AS (
      SELECT e.id, e.portal_enabled FROM enrollments e, period
       WHERE e.payment_status = 'paid' AND COALESCE(e.enrolled_at, e.created_at) >= period.s AND COALESCE(e.enrolled_at, e.created_at) < period.e
      UNION
      SELECT e.id, e.portal_enabled FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id, period
       WHERE s.status IN ('active', 'past_due') AND s.plan <> 'comp' AND s.paysimple_payment_id IS NOT NULL
         AND s.started_at >= period.s AND s.started_at < period.e
    )
    SELECT
      (SELECT COUNT(*) FROM enrollments e, period WHERE e.created_at >= period.s AND e.created_at < period.e)::int AS registrations,
      (SELECT COUNT(DISTINCT id) FROM paid)::int AS confirmed_paid,
      (SELECT COUNT(DISTINCT id) FROM paid WHERE portal_enabled IS TRUE)::int AS activated,
      (SELECT COUNT(DISTINCT p.id) FROM paid p WHERE p.portal_enabled IS TRUE AND (
         EXISTS (SELECT 1 FROM timeline_card_progress c WHERE c.enrollment_id = p.id AND c.status IN ('in_progress', 'completed') AND c.updated_at >= :since)
         OR EXISTS (SELECT 1 FROM student_navigation_events n WHERE n.enrollment_id = p.id AND n.created_at >= :since)))::int AS engaged`,
  { replacements: { startsOn, endsOn, since: new Date(now.getTime() - 7 * 86_400_000) }, type: QueryTypes.SELECT });
  return row ?? { registrations: 0, confirmed_paid: 0, activated: 0, engaged: 0 };
}
