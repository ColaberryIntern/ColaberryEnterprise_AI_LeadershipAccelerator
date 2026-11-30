/**
 * The Academics screen's reads (AO6.2), from this platform's database. READ ONLY: SELECTs with bound replacements,
 * typed at the call site. Rules honored:
 *   - only PAID enrollments sit in a cohort, and a comp (granted through grantFreeAccess) reads payment_status 'paid'
 *     too, so it shows as paid; withdrawn students have left the class (suspended stays, as on Current Classes)
 *   - a cohort is in flight when it has sessions spanning today (acceleratorCurrentClassesService's rule), or starting
 *     within 30 days; only accelerator cohorts (NULL counts as accelerator)
 *   - "not started" = no card ever in_progress or completed; an 'available' card is the platform unlocking it, not the
 *     student touching it
 * Registered as a READER in writerPairTripwires.test.ts (it reads payment_status = 'paid'). No enrollment_type or tier.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const PAID_IN_CLASS = `e.payment_status = 'paid' AND e.status::text <> 'withdrawn'`;
const STARTED = `EXISTS (SELECT 1 FROM timeline_card_progress p WHERE p.enrollment_id = e.id AND p.status IN ('in_progress', 'completed'))`;

export interface CohortRow { id: string; name: string; start_date: string; program: string | null; first_session: string; last_session: string; students: number; attendance: number | null; low_attendance: number; not_started: number }
export function readCohorts(today: string, soon: string): Promise<CohortRow[]> {
  return select<CohortRow>(`
    WITH s AS (SELECT cohort_id, MIN(session_date)::text AS first_session, MAX(session_date)::text AS last_session
                 FROM live_sessions WHERE status::text <> 'cancelled' GROUP BY cohort_id),
         c AS (SELECT c.id, c.name, c.start_date::text AS start_date, pb.name AS program, s.first_session, s.last_session
                 FROM cohorts c JOIN s ON s.cohort_id = c.id LEFT JOIN program_blueprints pb ON pb.id = c.program_id
                WHERE COALESCE(c.cohort_type, 'accelerator') = 'accelerator'
                  AND ((s.first_session <= :today AND s.last_session >= :today) OR (s.first_session > :today AND s.first_session <= :soon)))
    SELECT c.id, c.name, c.start_date, c.program, c.first_session, c.last_session,
           COUNT(e.id)::int AS students,
           ROUND(AVG(e.attendance_score))::int AS attendance,
           COUNT(e.id) FILTER (WHERE e.attendance_score < 60)::int AS low_attendance,
           COUNT(e.id) FILTER (WHERE NOT ${STARTED})::int AS not_started
      FROM c LEFT JOIN enrollments e ON e.cohort_id = c.id AND ${PAID_IN_CLASS}
     GROUP BY c.id, c.name, c.start_date, c.program, c.first_session, c.last_session
     ORDER BY c.start_date DESC`, { today, soon });
}

export interface StudentRow {
  id: string; full_name: string | null; cohort_id: string; enrolled_at: Date | string | null; attendance_score: number | null; started: boolean;
  last_activity: Date | string | null; assessment: string | null; payment_problem: boolean; curriculum_complete: boolean;
}
export function readCohortStudents(cohortIds: string[]): Promise<StudentRow[]> {
  if (!cohortIds.length) return Promise.resolve([]);
  return select<StudentRow>(`
    SELECT e.id, e.full_name, e.cohort_id, COALESCE(e.enrolled_at, e.created_at) AS enrolled_at, e.attendance_score,
           ${STARTED} AS started,
           GREATEST((SELECT MAX(p.updated_at) FROM timeline_card_progress p WHERE p.enrollment_id = e.id AND p.status IN ('in_progress', 'completed')),
                    (SELECT MAX(n.created_at) FROM student_navigation_events n WHERE n.enrollment_id = e.id)) AS last_activity,
           (SELECT a.status::text FROM student_assessments a WHERE a.enrollment_id = e.id ORDER BY a.created_at DESC LIMIT 1) AS assessment,
           EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.status = 'past_due') AS payment_problem,
           EXISTS (SELECT 1 FROM student_milestones m WHERE m.enrollment_id = e.id AND m.milestone_type = 'curriculum_complete') AS curriculum_complete
      FROM enrollments e
     WHERE e.cohort_id IN (:cohortIds) AND ${PAID_IN_CLASS}
     ORDER BY e.id
     LIMIT 1000`, { cohortIds });
}

export interface StatusRow { status: string; n: number }
/** Paid enrollments by status (active, completed, withdrawn, suspended). */
export function readStatusMix(): Promise<StatusRow[]> {
  return select<StatusRow>(`SELECT e.status::text AS status, COUNT(*)::int AS n FROM enrollments e WHERE e.payment_status = 'paid' GROUP BY 1`, {});
}

/** Each paying member's conversion: the EARLIEST paid annual or monthly subscription start, and that row's plan. Members
 *  only while they still hold an active or past-due paying subscription. */
export interface MemberRow { enrollment_id: string; full_name: string | null; plan: 'annual' | 'monthly'; converted_at: Date | string }
export function readMembers(): Promise<MemberRow[]> {
  return select<MemberRow>(`
    SELECT DISTINCT ON (s.enrollment_id) s.enrollment_id, e.full_name, s.plan, s.started_at AS converted_at
      FROM subscriptions s JOIN enrollments e ON e.id = s.enrollment_id
     WHERE s.plan IN ('annual', 'monthly') AND s.paysimple_payment_id IS NOT NULL AND s.started_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM subscriptions x WHERE x.enrollment_id = s.enrollment_id AND x.plan IN ('annual', 'monthly') AND x.status IN ('active', 'past_due'))
     ORDER BY s.enrollment_id, s.started_at ASC
     LIMIT 2000`, {});
}
