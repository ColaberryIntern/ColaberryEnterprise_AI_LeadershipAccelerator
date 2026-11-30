/**
 * The Academics screen (AO6.2, kit demo/Academics.html), from this platform's database.
 *
 *   cohorts     in flight or starting within 30 days: paid students, average completion (the curriculum's own graded-card
 *               definition, getCurriculumCompletion), attendance and the low-attendance count ONLY once a session has
 *               been held (before that attendance is not yet measured, never shown as 0%), not started, at risk
 *   nudges      students who need one: one deterministic suggested step each, the payment first when it is failing
 *   status mix  paid enrollments by status
 *   membership  anniversaries from each member's CONVERSION date (the earliest paid annual or monthly subscription
 *               start), never the cohort date; month ends clamp and recover (1/31 -> 2/28 -> 3/31), Feb 29 -> Feb 28
 *   completion  students who finished every graded card (curriculum_complete); certificates issued are not recorded
 *   not_read    re-enrollment, certificates issued, contract disputes, placement: no system this reads holds them
 * Pure rules (nextAnniversary, atRisk, nudgeFor, assembleAcademics) are tested without a database.
 */
import { periodEndMs } from '../../billing/billingPeriod';
import { getCurriculumCompletion } from '../../progression/milestoneService';
import { centralDay } from '../alerts/alertEngine';
import { readCohortStudents, readCohorts, readMembers, readStatusMix, type CohortRow, type MemberRow, type StatusRow, type StudentRow } from './academicsQueries';

const DAY = 86_400_000;
export const AT_RISK_ATTENDANCE = 60;
export const INACTIVE_DAYS = 7;

/** The first anniversary on or after `fromMs`: each month (monthly) or year (annual) from the conversion, on the
 *  conversion's own day of the month, clamped in short months and recovering after (periodEndMs). */
export function nextAnniversary(convertedMs: number, plan: 'annual' | 'monthly', fromMs: number): number {
  const day = new Date(convertedMs).getUTCDate();
  let at = convertedMs;
  for (let i = 0; i < 1200 && at < fromMs; i++) at = periodEndMs(at, plan === 'annual' ? 'year' : 'month', day);
  return at;
}

const ms = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : NaN);

export function atRisk(s: StudentRow, now: Date, sessionsHeld: boolean): string | null {
  if (s.payment_problem) return 'Recurring payment is past due';
  if (s.assessment === 'at_risk' || s.assessment === 'critical') return `Assessment: ${s.assessment.replace('_', ' ')}`;
  if (sessionsHeld && s.attendance_score !== null && s.attendance_score < AT_RISK_ATTENDANCE) return `Attendance ${Math.round(s.attendance_score)}%`;
  const last = ms(s.last_activity);
  if (s.started && !Number.isNaN(last) && now.getTime() - last > INACTIVE_DAYS * DAY) return `No activity for ${Math.floor((now.getTime() - last) / DAY)} days`;
  return null;
}

/** One suggested step per student, deterministic. Money first: re-engaging someone whose payment failed comes second. */
export function nudgeFor(s: StudentRow, now: Date, sessionsHeld: boolean): { changed: string; step: string } | null {
  if (s.payment_problem) return { changed: 'Recurring payment is past due', step: 'Resolve the payment first, then re-engage' };
  const enrolledDays = Math.floor((now.getTime() - ms(s.enrolled_at)) / DAY);
  if (!s.started && sessionsHeld && enrolledDays >= INACTIVE_DAYS) return { changed: `Has not started a card in ${enrolledDays} days`, step: 'Personal check-in; offer an AI help session' };
  const risk = atRisk(s, now, sessionsHeld);
  if (!risk) return null;
  if (risk.startsWith('Attendance')) return { changed: risk, step: 'Call about attendance' };
  if (risk.startsWith('Assessment')) return { changed: risk, step: 'Review the assessment with the student' };
  return { changed: risk, step: 'Check in' };
}

export interface AcademicsInput {
  now: Date; cohorts: CohortRow[]; students: StudentRow[]; completion: Map<string, number | null>;
  statusMix: StatusRow[]; members: MemberRow[];
}

export function assembleAcademics(i: AcademicsInput) {
  const pulled = i.now.toISOString();
  const today = centralDay(i.now);
  const monthStart = Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`);
  const monthEnd = Date.UTC(new Date(monthStart).getUTCFullYear(), new Date(monthStart).getUTCMonth() + 1, 1);
  const in30 = i.now.getTime() + 30 * DAY;
  // Held only once the first session's day is over: on that day itself the class may not have met yet.
  const held = new Map(i.cohorts.map((c) => [c.id, c.first_session < today]));
  const cohorts = i.cohorts.map((c) => {
    const ss = i.students.filter((s) => s.cohort_id === c.id);
    const pcts = ss.map((s) => i.completion.get(s.id)).filter((x): x is number => typeof x === 'number');
    const sessionsHeld = held.get(c.id) ?? false;
    return {
      id: c.id, name: c.name, program: c.program, start_date: c.start_date, first_session: c.first_session, last_session: c.last_session,
      students: c.students, sessions_held: sessionsHeld,
      average_completion: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
      attendance: sessionsHeld ? c.attendance : null,
      not_started: sessionsHeld ? c.not_started : null,
      at_risk: ss.filter((s) => atRisk(s, i.now, sessionsHeld) !== null).length,
    };
  });
  const nudges = i.students.flatMap((s) => {
    const n = nudgeFor(s, i.now, held.get(s.cohort_id) ?? false);
    return n ? [{ enrollment_id: s.id, name: s.full_name?.trim() || 'Unnamed student', cohort: i.cohorts.find((c) => c.id === s.cohort_id)?.name ?? '', ...n,
      last_activity: Number.isNaN(ms(s.last_activity)) ? null : new Date(ms(s.last_activity)).toISOString(), link: `/admin/admissions-ops/students/${s.id}` }] : [];
  }).sort((a, b) => (a.step.startsWith('Resolve') ? -1 : 0) - (b.step.startsWith('Resolve') ? -1 : 0) || a.name.localeCompare(b.name));
  // Two different questions: which anniversary falls in THIS month (counted from the 1st, so one already past this month
  // still counts) and which is next from today (for the coming 30 days).
  const anniversaries = i.members.map((m) => ({ ...m, next: nextAnniversary(ms(m.converted_at), m.plan, Date.parse(`${today}T00:00:00Z`)),
    inMonth: nextAnniversary(ms(m.converted_at), m.plan, monthStart) }));
  const statusOrder = ['active', 'completed', 'suspended', 'withdrawn'];
  const total = i.statusMix.reduce((a, s) => a + s.n, 0);
  return {
    generated_at: pulled, source: 'app_colaberry' as const, pulled_at: pulled,
    cohorts,
    nudges,
    status_mix: statusOrder.map((s) => { const n = i.statusMix.find((x) => x.status === s)?.n ?? 0; return { status: s, n, share: total ? Math.round((n / total) * 1000) / 10 : 0 }; }),
    membership: {
      members: i.members.length,
      anniversaries_this_month: anniversaries.filter((a) => a.inMonth >= monthStart && a.inMonth < monthEnd).length,
      next_30_days: anniversaries.filter((a) => a.next <= in30).sort((a, b) => a.next - b.next)
        .map((a) => ({ enrollment_id: a.enrollment_id, name: a.full_name?.trim() || 'Unnamed member', plan: a.plan, converted_on: new Date(ms(a.converted_at)).toISOString().slice(0, 10), anniversary: new Date(a.next).toISOString().slice(0, 10) })),
      note: 'Each anniversary counts from the member\'s conversion date (first paid subscription), not the cohort date.',
    },
    completion: { finished_all_cards: i.students.filter((s) => s.curriculum_complete).length, certificates_issued: null },
    not_read: [
      { what: 'Certificates issued', why: 'No system records issuing a Colaberry completion certificate; only eligibility (every graded card finished) is known' },
      { what: 'Re-enrollment and legacy transitions', why: 'Held only in the CCPP database, one person at a time' },
      { what: 'Contract disputes and placement', why: 'TFC and placement are not connected' },
    ],
  };
}
export type AcademicsPayload = ReturnType<typeof assembleAcademics>;

/** Percent of graded cards completed, from the curriculum's own definition; null when the student has no graded cards. */
export async function completionPct(id: string): Promise<number | null> {
  const c = await getCurriculumCompletion(id);
  const graded = c.weeks.reduce((a, w) => a + w.graded, 0);
  return graded ? Math.round((c.weeks.reduce((a, w) => a + w.completed, 0) / graded) * 100) : null;
}

export async function buildAcademics(now: Date = new Date()) {
  const today = centralDay(now);
  const soon = new Date(now.getTime() + 30 * DAY).toISOString().slice(0, 10);
  const [cohorts, statusMix, members] = await Promise.all([readCohorts(today, soon), readStatusMix(), readMembers()]);
  const students = await readCohortStudents(cohorts.map((c) => c.id));
  const completion = new Map<string, number | null>();
  // Bounded: one curriculum read per student, six at a time, at most 300 students (a cohort is about 30).
  const ids = students.slice(0, 300).map((s) => s.id);
  for (let k = 0; k < ids.length; k += 6) {
    const batch = ids.slice(k, k + 6);
    // One student's curriculum read failing shows that student's completion as unknown, logged; it never fails the page.
    const got = await Promise.all(batch.map((id) => completionPct(id).catch((err: unknown) => {
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_completion_failed',
        outcome: 'failure', error_class: (err as { name?: string })?.name ?? 'DatabaseError', context: { enrollment_id: id } }));
      return null;
    })));
    batch.forEach((id, j) => completion.set(id, got[j]));
  }
  return assembleAcademics({ now, cohorts, students, completion, statusMix, members });
}
