import { Op } from 'sequelize';
import {
  Cohort, Enrollment, LiveSession, AttendanceRecord, AssignmentSubmission, Lead, CampaignLead, Subscription,
  ProgramBlueprint,
} from '../models';
import { env } from '../config/env';
import { cancelScheduledMessagesWhere } from './scheduling/cancelScheduledMessage';
import { convertTo24h, classInstant } from './centralDate';

// PaySimple dashboard base for the admin "open this payer in PaySimple" deep link.
// Override with PAYSIMPLE_DASHBOARD_BASE if the account uses a different host.
const PAYSIMPLE_DASHBOARD_BASE = process.env.PAYSIMPLE_DASHBOARD_BASE || 'https://app.paysimple.com';

export async function listSessionsByCohort(cohortId: string) {
  return LiveSession.findAll({
    where: { cohort_id: cohortId },
    order: [['session_number', 'ASC']],
    include: [{ model: AttendanceRecord, as: 'attendanceRecords' }],
  });
}

export async function getSession(sessionId: string) {
  return LiveSession.findByPk(sessionId, {
    include: [
      { model: AttendanceRecord, as: 'attendanceRecords', include: [{ model: Enrollment, as: 'enrollment' }] },
      { model: AssignmentSubmission, as: 'submissions', include: [{ model: Enrollment, as: 'enrollment' }] },
    ],
  });
}

export async function createSession(data: {
  cohort_id: string;
  session_number: number;
  title: string;
  description?: string;
  session_date: string;
  start_time: string;
  end_time: string;
  session_type?: 'core' | 'lab';
  meeting_link?: string;
  curriculum_json?: any;
  materials_json?: any;
}, opts: { liveEnabled?: boolean } = {}) {
  const session = await LiveSession.create(data as any);
  const roomId = await resolveRoomId(session);
  // D18: carried back beside the saved session rather than left in a log nobody reads.
  const liveWarning = opts.liveEnabled ? await enableLiveForSession(session, roomId) : null;
  return Object.assign(session, { liveWarning });
}

/**
 * Colaberry Commons — the linked cohort room for an official session (acceptance criterion #1).
 * Best-effort, idempotent and flag-gated: it never blocks or fails session creation, and does
 * nothing when the feature is off. Lazily imported so the community-rooms tree only loads when
 * enabled.
 *
 * Returns the room id because Colaberry Live needs it: `room_id` is the ONLY key joining a
 * broadcast occurrence to anything else in the portal. `ensureRoomForSession` returns the room
 * whether it created one or found one, so this is safe to call for an existing session.
 */
export async function resolveRoomId(session: { id: string }): Promise<string | null> {
  if (!env.communityRoomsEnabled) return null;
  try {
    const { ensureRoomForSession } = await import('./communityRooms/roomService');
    const room = await ensureRoomForSession(session as any);
    return (room as any)?.id ?? null;
  } catch (err: any) {
    console.warn('[CommunityRooms] ensureRoomForSession failed (non-fatal):', err?.message);
    return null;
  }
}

/**
 * Colaberry Live — bring the broadcast occurrence into being for a session marked live.
 *
 * Same posture as the room block: best-effort and non-fatal, because a broadcast problem must
 * not stop a class from being scheduled. A refusal is logged with its machine-readable reason
 * rather than swallowed — "no occurrence was created" is something the admin needs to be able
 * to find out afterwards.
 *
 * Deliberately NOT gated on `env.broadcastEnabled`. A private, scheduled occurrence is inert
 * while that flag is off: discovery only surfaces active states, and private occurrences are
 * hidden from anyone not room-eligible. Gating creation on it would force the feature to be
 * switched on globally before a class could even be set up, which inverts the workflow.
 *
 * D18: IT RETURNS THE FAILURE NOW, INSTEAD OF ONLY WRITING IT TO A LOG.
 *
 * Both paths here used to end in `console.warn`. An admin ticking "live" on a class whose
 * occurrence was then refused got a 201 and a session that looked set up, and found out when
 * somebody opened the class on the night and there was nothing to broadcast. The only record
 * was a line in a container log nobody reads.
 *
 * Still non-fatal, deliberately. The session is a real thing that was really saved, and
 * throwing would roll back a legitimate edit because a secondary feature could not be set up.
 * The warning travels beside the saved session instead, so the surface can say both.
 *
 * Returns null when there is nothing to report.
 */
async function enableLiveForSession(
  session: { id: string }, roomId: string | null,
): Promise<string | null> {
  try {
    const { ensureOccurrenceForSession } = await import('./broadcast/broadcastSessionOccurrence');
    const result = await ensureOccurrenceForSession(session as any, roomId);
    if (result.outcome === 'refused') {
      const detail = result.detail ? ` (${result.detail})` : '';
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
        event: 'live_occurrence_refused', outcome: 'failure', error_class: 'OccurrenceRefused',
        context: { sessionId: session.id, reason: result.reason, detail: result.detail ?? null },
      }));
      return `This class was saved, but Colaberry Live was not set up for it: ${result.reason}${detail}.`;
    }
    return null;
  } catch (err: any) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'live_occurrence_failed', outcome: 'failure',
      error_class: err?.name ?? 'UnexpectedError',
      context: { sessionId: session.id, error: err?.message ?? 'unknown' },
    }));
    return 'This class was saved, but setting up Colaberry Live for it did not complete. '
      + 'Open Studio setup for this class to check.';
  }
}

export async function updateSession(sessionId: string, data: Partial<{
  title: string;
  description: string;
  session_date: string;
  start_time: string;
  end_time: string;
  session_type: 'core' | 'lab';
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  meeting_link: string;
  recording_url: string;
  materials_json: any;
  curriculum_json: any;
}>, opts: { liveEnabled?: boolean } = {}) {
  const session = await LiveSession.findByPk(sessionId);
  if (!session) return null;
  await session.update(data);
  // Enabling live on an edit has to work too: the admin page uses ONE modal for Add and Edit.
  // This also covers a rescheduled class — the occurrence key embeds the start instant, so
  // ensureOccurrenceForSession re-times the existing occurrence rather than minting a second.
  // Turning live OFF is out of scope for L7.1: cancelling an occurrence is a producer command,
  // and making a form checkbox silently cancel a show is not a decision to take implicitly.
  // Also re-run when live is ALREADY enabled, even if the box was not ticked on this edit.
  // Otherwise rescheduling a live class leaves its occurrence at the old instant: the key
  // embeds the start time, and the preview window and access decision are measured from it.
  // Requiring the admin to re-tick a checkbox to keep the two in sync is a bug waiting to
  // happen on the one edit nobody thinks of as a broadcast change.
  let liveWarning: string | null = null;
  if (opts.liveEnabled || await liveAlreadyEnabled(session.id)) {
    liveWarning = await enableLiveForSession(session, await resolveRoomId(session));
  }
  return Object.assign(session, { liveWarning });
}

/** Non-fatal lookup: an error here must not turn a session edit into a failure. */
async function liveAlreadyEnabled(sessionId: string): Promise<boolean> {
  try {
    const { isLiveEnabledForSession } = await import('./broadcast/broadcastSessionOccurrence');
    return await isLiveEnabledForSession(sessionId);
  } catch (err: any) {
    console.warn('[ColaberryLive] isLiveEnabledForSession failed (non-fatal):', err?.message);
    return false;
  }
}

export async function deleteSession(sessionId: string) {
  const session = await LiveSession.findByPk(sessionId);
  if (!session) return false;
  const cohortId = session.cohort_id; // capture before delete so we can compact after
  await AttendanceRecord.destroy({ where: { session_id: sessionId } });
  await AssignmentSubmission.destroy({ where: { session_id: sessionId } });
  await session.destroy();
  // Compact the remaining sessions up (renumber + re-date) so there is no gap.
  // Lazy import avoids any import cycle with sessionScheduleService.
  const { reflowCohortSchedule } = await import('./sessionScheduleService');
  await reflowCohortSchedule(cohortId);
  return true;
}

export async function getSessionAttendance(sessionId: string) {
  return AttendanceRecord.findAll({
    where: { session_id: sessionId },
    include: [{ model: Enrollment, as: 'enrollment' }],
    order: [['created_at', 'ASC']],
  });
}

export async function markAttendance(data: {
  enrollment_id: string;
  session_id: string;
  status: 'present' | 'absent' | 'excused' | 'late';
  marked_by?: 'system' | 'admin' | 'self';
  join_time?: Date;
  leave_time?: Date;
  duration_minutes?: number;
  notes?: string;
}) {
  const [record, created] = await AttendanceRecord.findOrCreate({
    where: { enrollment_id: data.enrollment_id, session_id: data.session_id },
    defaults: data as any,
  });
  if (!created) {
    await record.update(data);
  }
  return record;
}

export async function bulkMarkAttendance(sessionId: string, records: Array<{
  enrollment_id: string;
  status: 'present' | 'absent' | 'excused' | 'late';
}>) {
  const results = [];
  for (const rec of records) {
    const result = await markAttendance({
      enrollment_id: rec.enrollment_id,
      session_id: sessionId,
      status: rec.status,
      marked_by: 'admin',
    });
    results.push(result);
  }
  return results;
}

export async function updateAttendanceRecord(recordId: string, data: Partial<{
  status: 'present' | 'absent' | 'excused' | 'late';
  join_time: Date;
  leave_time: Date;
  duration_minutes: number;
  notes: string;
}>) {
  const record = await AttendanceRecord.findByPk(recordId);
  if (!record) return null;
  await record.update(data);
  return record;
}

export async function listSubmissionsByEnrollment(enrollmentId: string) {
  return AssignmentSubmission.findAll({
    where: { enrollment_id: enrollmentId },
    include: [{ model: LiveSession, as: 'session' }],
    order: [['created_at', 'DESC']],
  });
}

export async function listSubmissionsBySession(sessionId: string) {
  return AssignmentSubmission.findAll({
    where: { session_id: sessionId },
    include: [{ model: Enrollment, as: 'enrollment' }],
    order: [['created_at', 'DESC']],
  });
}

export async function createSubmission(data: {
  enrollment_id: string;
  session_id?: string;
  assignment_type: 'prework_intake' | 'prework_upload' | 'build_lab' | 'evidence' | 'reflection';
  title: string;
  content_json?: any;
  file_path?: string;
  file_name?: string;
}) {
  const submission = await AssignmentSubmission.create({
    ...data,
    status: 'submitted',
    submitted_at: new Date(),
  } as any);

  // Non-blocking: failure here must never affect the submission response
  import('./mentorFeedbackService').then(svc =>
    svc.processSubmissionForMentor(submission.id)
  ).catch(err => console.error('[Accelerator] Mentor feedback trigger failed:', err.message));

  return submission;
}

export async function updateSubmission(submissionId: string, data: Partial<{
  status: 'pending' | 'submitted' | 'reviewed' | 'flagged';
  score: number;
  reviewer_notes: string;
  content_json: any;
  file_path: string;
  file_name: string;
}>) {
  const sub = await AssignmentSubmission.findByPk(submissionId);
  if (!sub) return null;
  if (data.status === 'reviewed' || data.score !== undefined) {
    (data as any).reviewed_at = new Date();
  }
  await sub.update(data);

  // Trigger portfolio enhancement refresh (non-blocking)
  if (data.status === 'reviewed' || data.score !== undefined) {
    import('./portfolioEnhancementService').then(svc =>
      svc.refreshProjectOutputs(sub.enrollment_id)
    ).catch(err => console.error('[Accelerator] Portfolio refresh failed:', err.message));
  }

  return sub;
}

const WEIGHT_PREWORK = 0.30;
const WEIGHT_ATTENDANCE = 0.40;
const WEIGHT_ASSIGNMENT = 0.30;

export async function computeReadinessScore(enrollmentId: string) {
  const enrollment = await Enrollment.findByPk(enrollmentId);
  if (!enrollment) return null;

  const cohortSessions = await LiveSession.findAll({
    where: { cohort_id: enrollment.cohort_id, status: { [Op.ne]: 'cancelled' } },
  });
  // Attendance can only be measured against classes that have actually happened.
  // Dividing by every scheduled session — including ones weeks in the future in a
  // multi-week program — made a student who attended every class held so far read
  // as having near-zero attendance (e.g. 2 of 25 total sessions = 8%, when the
  // real answer is 2 of 3 sessions actually held = 67%).
  const sessionsHeldSoFar = cohortSessions.filter((s) => s.status === 'completed' || s.status === 'live').length;

  const attendanceRecords = await AttendanceRecord.findAll({
    where: { enrollment_id: enrollmentId },
  });
  const attended = attendanceRecords.filter(
    (r) => r.status === 'present' || r.status === 'late'
  ).length;
  const attendanceScore = sessionsHeldSoFar > 0 ? (attended / sessionsHeldSoFar) * 100 : 0;

  const preworkSubs = await AssignmentSubmission.findAll({
    where: {
      enrollment_id: enrollmentId,
      assignment_type: { [Op.in]: ['prework_intake', 'prework_upload'] },
    },
  });
  const preworkSubmitted = preworkSubs.filter(
    (s) => s.status === 'submitted' || s.status === 'reviewed'
  ).length;
  const preworkExpected = cohortSessions.filter((s) => s.session_type === 'core').length || 1;
  const preworkScore = Math.min((preworkSubmitted / preworkExpected) * 100, 100);

  const allSubs = await AssignmentSubmission.findAll({
    where: {
      enrollment_id: enrollmentId,
      assignment_type: { [Op.in]: ['build_lab', 'evidence', 'reflection'] },
    },
  });
  const reviewed = allSubs.filter((s) => s.status === 'reviewed' && s.score != null);
  let assignmentScore: number;
  if (reviewed.length > 0) {
    assignmentScore = reviewed.reduce((sum, s) => sum + (s.score || 0), 0) / reviewed.length;
  } else {
    const submitted = allSubs.filter(
      (s) => s.status === 'submitted' || s.status === 'reviewed'
    ).length;
    assignmentScore = allSubs.length > 0 ? (submitted / Math.max(allSubs.length, 1)) * 100 : 0;
  }

  const readinessScore =
    preworkScore * WEIGHT_PREWORK +
    attendanceScore * WEIGHT_ATTENDANCE +
    assignmentScore * WEIGHT_ASSIGNMENT;

  await enrollment.update({
    readiness_score: Math.round(readinessScore * 100) / 100,
    prework_score: Math.round(preworkScore * 100) / 100,
    attendance_score: Math.round(attendanceScore * 100) / 100,
    assignment_score: Math.round(assignmentScore * 100) / 100,
  });

  return {
    readiness_score: enrollment.readiness_score,
    prework_score: enrollment.prework_score,
    attendance_score: enrollment.attendance_score,
    assignment_score: enrollment.assignment_score,
  };
}

export async function computeAllReadinessScores(cohortId: string) {
  const enrollments = await Enrollment.findAll({
    where: { cohort_id: cohortId, status: 'active' },
  });
  const results = [];
  for (const e of enrollments) {
    const scores = await computeReadinessScore(e.id);
    results.push({ enrollment_id: e.id, full_name: e.full_name, ...scores });
  }
  return results;
}

export async function getCohortDashboard(cohortId: string) {
  const [cohort, sessions, enrollments] = await Promise.all([
    // Course -> Cohort -> Session distinction: the parent Course (ProgramBlueprint)
    // is included so the admin UI can label which course this cohort belongs to,
    // rather than leaving program_id as an opaque id (see AdminAcceleratorPage's
    // course/cohort breadcrumb).
    Cohort.findByPk(cohortId, {
      include: [{ model: ProgramBlueprint, as: 'program', attributes: ['id', 'name'] }],
    }),
    LiveSession.findAll({ where: { cohort_id: cohortId }, order: [['session_number', 'ASC']] }),
    Enrollment.findAll({ where: { cohort_id: cohortId, status: 'active' } }),
  ]);

  if (!cohort) return null;

  const totalSessions = sessions.length;
  const completedSessions = sessions.filter((s) => s.status === 'completed').length;
  const nextSession = sessions.find((s) => s.status === 'scheduled');

  const avgReadiness = enrollments.length > 0
    ? enrollments.reduce((sum, e) => sum + (e.readiness_score || 0), 0) / enrollments.length
    : 0;
  const avgAttendance = enrollments.length > 0
    ? enrollments.reduce((sum, e) => sum + (e.attendance_score || 0), 0) / enrollments.length
    : 0;

  return {
    cohort,
    stats: {
      total_sessions: totalSessions,
      completed_sessions: completedSessions,
      total_enrollments: enrollments.length,
      avg_readiness: Math.round(avgReadiness * 100) / 100,
      avg_attendance: Math.round(avgAttendance * 100) / 100,
    },
    next_session: nextSession,
    sessions,
    enrollments,
    // Days off (skipped class dates) so the admin sessions view can show/un-skip
    // them on initial load — the page loads sessions via this dashboard endpoint.
    skipped_dates: ((cohort as any).settings_json?.schedule?.skipped_dates) || [],
  };
}


// -- Class Dashboard --
//
// No historical score-snapshot table exists in this codebase (confirmed at
// DISCOVER time) — Enrollment.readiness_score/attendance_score/etc. are
// overwritten in place on every recompute, not stored over time. Trend
// indicators here are therefore DERIVED from session-ordered attendance and
// submission data (the one real "over time" substrate that does exist), not
// from a fabricated history. avg_readiness has no derivable series of its own
// (it's a composite blend, not tracked per-session) and deliberately carries no
// trend arrow rather than inventing one.

export type TrendDirection = 'up' | 'down' | 'flat';

// Percentage-point gap required before a direction is reported as up/down
// rather than flat — prevents the arrow from flickering on noise in small
// cohorts (a defensible default, not a claim of statistical rigor).
const TREND_THRESHOLD_POINTS = 3;

/**
 * Pure: compares the average of the last min(3, n-1) points against the
 * average of everything before them. Fewer than 2 points is not enough signal
 * to claim a trend either way.
 */
export function computeTrendDirection(series: number[]): TrendDirection {
  if (series.length < 2) return 'flat';
  const recentCount = Math.min(3, series.length - 1);
  const splitAt = series.length - recentCount;
  const earlier = series.slice(0, splitAt);
  const recent = series.slice(splitAt);
  const avg = (arr: number[]) => arr.reduce((sum, v) => sum + v, 0) / arr.length;
  const diff = avg(recent) - avg(earlier);
  if (diff > TREND_THRESHOLD_POINTS) return 'up';
  if (diff < -TREND_THRESHOLD_POINTS) return 'down';
  return 'flat';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface ClassDashboardSessionPoint {
  session_number: number;
  session_title: string;
  /** % of active enrollments marked present/late for this session. */
  attendance_rate: number;
  /** % of this session's tied build_lab/evidence/reflection submissions that
   *  are reviewed with a score. Null when no such assignment was due yet for
   *  this session (not zero — "not applicable" vs "zero completion" matter). */
  submission_rate: number | null;
}

export interface ClassDashboardStudentRow {
  enrollment_id: string;
  full_name: string;
  readiness_score: number | null;
  prework_score: number | null;
  attendance_score: number | null;
  assignment_score: number | null;
  maturity_level: number;
  /** This student's OWN recent-vs-earlier attendance trend, from their own
   *  AttendanceRecord rows across the cohort's past sessions. */
  attendance_trend: TrendDirection;
}

export interface ClassDashboard {
  cohort_id: string;
  kpis: {
    avg_readiness: { value: number };
    avg_attendance: { value: number; trend: TrendDirection };
    avg_assignment: { value: number; trend: TrendDirection };
    /** prework_intake + prework_upload completion — not session-ordered (both
     *  precede session 1), reported as a single point-in-time stat rather than
     *  forced into the per-session trend series. */
    prework_completion_rate: number;
  };
  session_series: ClassDashboardSessionPoint[];
  students: ClassDashboardStudentRow[];
}

export async function getClassDashboard(cohortId: string): Promise<ClassDashboard | null> {
  const cohort = await Cohort.findByPk(cohortId);
  if (!cohort) return null;

  const enrollments = await Enrollment.findAll({ where: { cohort_id: cohortId, status: 'active' } });
  const sessions = await LiveSession.findAll({
    where: { cohort_id: cohortId, status: { [Op.ne]: 'cancelled' } },
    order: [['session_number', 'ASC']],
  });
  const sessionIds = sessions.map((s) => s.id);
  const enrollmentIds = enrollments.map((e) => e.id);

  const [attendanceRecords, submissions] = await Promise.all([
    sessionIds.length ? AttendanceRecord.findAll({ where: { session_id: { [Op.in]: sessionIds } } }) : Promise.resolve([]),
    enrollmentIds.length ? AssignmentSubmission.findAll({ where: { enrollment_id: { [Op.in]: enrollmentIds } } }) : Promise.resolve([]),
  ]);

  // Only sessions that have actually happened contribute to the trend series —
  // a still-`scheduled` future session has no attendance yet, and reading that
  // as "0% attendance" would misrepresent it as a decline rather than "hasn't
  // happened."
  const pastSessions = sessions.filter((s) => s.status === 'completed' || s.status === 'live');

  const sessionSeries: ClassDashboardSessionPoint[] = pastSessions.map((s) => {
    const sessionAttendance = attendanceRecords.filter((r) => r.session_id === s.id);
    const presentCount = sessionAttendance.filter((r) => r.status === 'present' || r.status === 'late').length;
    const attendanceRate = enrollments.length > 0 ? (presentCount / enrollments.length) * 100 : 0;

    const sessionSubs = submissions.filter(
      (sub) => sub.session_id === s.id && ['build_lab', 'evidence', 'reflection'].includes(sub.assignment_type)
    );
    const submissionRate = sessionSubs.length > 0
      ? (sessionSubs.filter((sub) => sub.status === 'reviewed' && sub.score != null).length / sessionSubs.length) * 100
      : null;

    return {
      session_number: s.session_number,
      session_title: s.title,
      attendance_rate: round2(attendanceRate),
      submission_rate: submissionRate != null ? round2(submissionRate) : null,
    };
  });

  const attendanceRateSeries = sessionSeries.map((p) => p.attendance_rate);
  const submissionRateSeries = sessionSeries
    .map((p) => p.submission_rate)
    .filter((v): v is number => v != null);

  // Cohort-wide prework completion: two assignment_type slots per student
  // (prework_intake + prework_upload), matching computeReadinessScore's own
  // per-student expectation of the same two types, aggregated across the cohort.
  const preworkSubs = submissions.filter((sub) => ['prework_intake', 'prework_upload'].includes(sub.assignment_type));
  const preworkSubmittedCount = preworkSubs.filter((sub) => sub.status === 'submitted' || sub.status === 'reviewed').length;
  const preworkExpected = enrollments.length * 2;
  const preworkCompletionRate = preworkExpected > 0 ? Math.min((preworkSubmittedCount / preworkExpected) * 100, 100) : 0;

  const avg = (arr: number[]) => (arr.length > 0 ? arr.reduce((sum, v) => sum + v, 0) / arr.length : 0);
  const avgReadiness = avg(enrollments.map((e) => e.readiness_score || 0));
  const avgAttendance = avg(enrollments.map((e) => e.attendance_score || 0));
  const avgAssignment = avg(enrollments.map((e) => e.assignment_score || 0));

  const pastSessionIdsInOrder = pastSessions.map((s) => s.id);
  const students: ClassDashboardStudentRow[] = enrollments.map((e) => {
    // A missing record for a past session counts as not-attended, same
    // convention computeReadinessScore already uses (divides by total sessions,
    // not just sessions with a record).
    const ownAttendanceSeries = pastSessionIdsInOrder.map((sid) => {
      const rec = attendanceRecords.find((r) => r.enrollment_id === e.id && r.session_id === sid);
      return rec && (rec.status === 'present' || rec.status === 'late') ? 100 : 0;
    });
    return {
      enrollment_id: e.id,
      full_name: e.full_name,
      readiness_score: e.readiness_score,
      prework_score: e.prework_score,
      attendance_score: e.attendance_score,
      assignment_score: e.assignment_score,
      maturity_level: e.maturity_level,
      attendance_trend: computeTrendDirection(ownAttendanceSeries),
    };
  });

  return {
    cohort_id: cohortId,
    kpis: {
      avg_readiness: { value: round2(avgReadiness) },
      avg_attendance: { value: round2(avgAttendance), trend: computeTrendDirection(attendanceRateSeries) },
      avg_assignment: { value: round2(avgAssignment), trend: computeTrendDirection(submissionRateSeries) },
      prework_completion_rate: round2(preworkCompletionRate),
    },
    session_series: sessionSeries,
    students,
  };
}


// -- Post-Session Processing --

export async function detectAbsentParticipants(sessionId: string) {
  const session = await LiveSession.findByPk(sessionId);
  if (!session) return [];

  const enrollments = await Enrollment.findAll({
    where: { cohort_id: session.cohort_id, status: 'active' },
  });

  const attendanceRecords = await AttendanceRecord.findAll({
    where: { session_id: sessionId },
  });

  const attendedIds = new Set(
    attendanceRecords
      .filter((r) => r.status === 'present' || r.status === 'late' || r.status === 'excused')
      .map((r) => r.enrollment_id)
  );

  const absent: Array<{ enrollment: InstanceType<typeof Enrollment>; consecutiveMisses: number; missedTitles: string[] }> = [];

  for (const enrollment of enrollments) {
    if (attendedIds.has(enrollment.id)) continue;

    // Auto-mark absent if no record exists
    await markAttendance({
      enrollment_id: enrollment.id,
      session_id: sessionId,
      status: 'absent',
      marked_by: 'system',
    });

    // Count consecutive misses (most recent sessions first)
    const cohortSessions = await LiveSession.findAll({
      where: { cohort_id: session.cohort_id, status: 'completed' },
      order: [['session_number', 'DESC']],
    });

    let consecutiveMisses = 0;
    const missedTitles: string[] = [];
    for (const s of cohortSessions) {
      const record = await AttendanceRecord.findOne({
        where: { enrollment_id: enrollment.id, session_id: s.id },
      });
      if (!record || record.status === 'absent') {
        consecutiveMisses++;
        missedTitles.push(`#${s.session_number} ${s.title}`);
      } else {
        break;
      }
    }

    absent.push({ enrollment, consecutiveMisses, missedTitles });
  }

  return absent;
}

// classInstant/convertTo24h moved to centralDate.ts — see that file for the
// full root-cause history of the Central-wall-clock-read-as-UTC incident.

/** Pure: is `session` due to start within (now, cutoff]? Exported for testing. */
export function isSessionUpcoming(
  session: { session_date: string; start_time: string },
  now: Date,
  cutoff: Date,
): boolean {
  const sessionDateTime = classInstant(session.session_date, session.start_time);
  return sessionDateTime > now && sessionDateTime <= cutoff;
}

/** Pure: should a still-'scheduled' session flip to 'live' at `now`? Exported for testing. */
export function isSessionDueLive(
  session: { session_date: string; start_time: string },
  now: Date,
): boolean {
  const startTime = classInstant(session.session_date, session.start_time);
  const fifteenMinBefore = new Date(startTime.getTime() - 15 * 60 * 1000);
  // Upper bound guards against a session left 'scheduled' well past its own
  // start (e.g. a manual status reset) being re-flagged live long after the
  // fact once the day-window query below picks it up again the next day.
  const sixHoursAfterStart = new Date(startTime.getTime() + 6 * 60 * 60 * 1000);
  return now >= fifteenMinBefore && now < sixHoursAfterStart;
}

/** Pure: should a 'live' session flip to 'completed' at `now`? Exported for testing. */
export function isSessionDueCompleted(
  session: { session_date: string; end_time: string },
  now: Date,
): boolean {
  const endTime = classInstant(session.session_date, session.end_time);
  const thirtyMinAfterEnd = new Date(endTime.getTime() + 30 * 60 * 1000);
  return now >= thirtyMinAfterEnd;
}

export async function getUpcomingSessions(hoursAhead: number) {
  const now = new Date();
  const cutoff = new Date(now.getTime() + hoursAhead * 60 * 60 * 1000);

  // Widen the DB date-window by a day on each side to absorb the Central/UTC
  // calendar-date skew — isSessionUpcoming() below does the precise comparison.
  const todayStr = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const cutoffStr = new Date(cutoff.getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const sessions = await LiveSession.findAll({
    where: {
      status: 'scheduled',
      session_date: {
        [Op.between]: [todayStr, cutoffStr],
      },
    },
    include: [{ model: Cohort, as: 'cohort' }],
  });

  return sessions.filter((s) => isSessionUpcoming(s, now, cutoff));
}

export async function getSessionsToMarkLive() {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const yesterdayStr = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const sessions = await LiveSession.findAll({
    where: { status: 'scheduled', session_date: { [Op.in]: [todayStr, yesterdayStr] } },
  });

  return sessions.filter((s) => isSessionDueLive(s, now));
}

export async function getSessionsToMarkCompleted() {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const yesterdayStr = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const sessions = await LiveSession.findAll({
    where: {
      status: 'live',
      session_date: { [Op.in]: [todayStr, yesterdayStr] },
    },
  });

  return sessions.filter((s) => isSessionDueCompleted(s, now));
}

// convertTo24h and classInstant now live in centralDate.ts — recording ingest
// needs classInstant too, and importing it from here dragged the whole
// Sequelize model graph into that module. Imported above (this file calls them
// itself) and re-exported here so existing callers and tests keep working.
// NOTE: `export { x } from './y'` alone does NOT bind the name locally — doing
// that broke every session-lifecycle test with "classInstant is not defined".
export { convertTo24h, classInstant };

// -- Enrollment Management --

export async function listCohortEnrollments(cohortId: string) {
  const enrollments = await Enrollment.findAll({
    where: { cohort_id: cohortId },
    order: [['created_at', 'DESC']],
    include: [{ model: Cohort, as: 'cohort', attributes: ['name'] }],
  });

  // Enrich each enrollment with the acquisition/click data we captured on the
  // matching Lead (where they signed up from + UTM attribution), so the admin can
  // see where a prospect came from. One query for all emails — no N+1.
  const emails = Array.from(
    new Set(enrollments.map((e) => (e.email || '').toLowerCase().trim()).filter(Boolean))
  );
  const leads = emails.length
    ? await Lead.findAll({
        where: { email: { [Op.in]: emails } },
        attributes: ['email', 'source', 'form_type', 'utm_source', 'utm_campaign', 'page_url', 'created_at'],
      })
    : [];
  const leadByEmail = new Map<string, Lead>();
  for (const l of leads) {
    const key = (l.email || '').toLowerCase().trim();
    const prev = leadByEmail.get(key);
    // Keep the earliest lead (first touch) when an email has several.
    if (!prev || new Date(l.created_at ?? 0) < new Date(prev.created_at ?? 0)) leadByEmail.set(key, l);
  }

  // Subscription enrichment: the student's self-serve paid plan (monthly/annual/comp)
  // so the admin can see who is actually on a paid subscription vs a one-off/none.
  // Latest subscription per enrollment; one query, no N+1.
  const enrollmentIds = enrollments.map((e) => e.id);
  const subs = enrollmentIds.length
    ? await Subscription.findAll({ where: { enrollment_id: { [Op.in]: enrollmentIds } }, order: [['created_at', 'DESC']] })
    : [];
  const subByEnrollment = new Map<string, Subscription>();
  for (const s of subs) if (!subByEnrollment.has(s.enrollment_id)) subByEnrollment.set(s.enrollment_id, s);

  return enrollments.map((e) => {
    const lead = leadByEmail.get((e.email || '').toLowerCase().trim());
    const json = e.toJSON() as any;
    // Never leak the reusable portal login token into the list payload.
    delete json.portal_token;
    delete json.portal_token_expires_at;
    const sub = subByEnrollment.get(e.id);
    // PaySimple customer id lives on the enrollment and/or the subscription.
    const psCustomerId = json.paysimple_customer_id || sub?.paysimple_customer_id || null;
    return {
      ...json,
      lead_source: lead?.source ?? null,
      form_type: lead?.form_type ?? null,
      utm_source: lead?.utm_source ?? null,
      utm_campaign: lead?.utm_campaign ?? null,
      page_url: lead?.page_url ?? null,
      // Paid-subscription visibility for the admin roster.
      subscription: sub
        // created_at is when the checkout was started; with a pending status and
        // no payment it is the abandoned-checkout date the roster shows.
        ? { plan: sub.plan, status: sub.status, amount_cents: sub.amount_cents, current_period_end: sub.current_period_end, created_at: sub.created_at }
        : null,
      // Deep link to the payer's record in PaySimple (best-effort; base is overridable).
      paysimple_url: psCustomerId ? `${PAYSIMPLE_DASHBOARD_BASE}/#/customer/${psCustomerId}` : null,
    };
  });
}

/**
 * Build a one-click portal login URL so an admin can use the portal exactly as a given participant sees it.
 * SC8.3a (R5_DESIGN_NOTE.md D2): sign-in links now work once, so this must NOT read or write the student's
 * portal_token (it used to reuse it, so the admin's click spent the student's own pending link). It mints a 1-hour
 * participant session instead and carries it in the URL HASH (kept out of query strings, server logs and referrers),
 * the way getReadOnlyViewAsUrl does; /portal/sign-in-as stores it as a full session. Returns null if the enrollment
 * doesn't exist.
 */
export async function getPortalLoginUrl(enrollmentId: string): Promise<string | null> {
  const enrollment = await Enrollment.findByPk(enrollmentId);
  if (!enrollment) return null;
  const { signParticipantJwt } = await import('./participantService');
  const token = signParticipantJwt({ id: enrollment.id, email: enrollment.email, cohort_id: enrollment.cohort_id }, { expiresIn: '1h' });
  const base = (env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/$/, '');
  return `${base}/portal/sign-in-as#t=${token}`;
}

/**
 * Read-only "View as member" portal URL. Mints a `read_only` participant JWT
 * (server blocks every write) and returns a `/portal/view-as` link carrying it
 * in the URL HASH (kept out of query strings / server logs / referrers). Unlike
 * getPortalLoginUrl this does NOT mint a real login session — it's a scoped,
 * observe-only token. Returns null if the enrollment is missing.
 */
export async function getReadOnlyViewAsUrl(enrollmentId: string, impersonatedBy: string): Promise<string | null> {
  const enrollment = await Enrollment.findByPk(enrollmentId);
  if (!enrollment) return null;
  const { signReadOnlyParticipantJwt } = await import('./participantService');
  const token = signReadOnlyParticipantJwt(
    { id: enrollment.id, email: enrollment.email, cohort_id: enrollment.cohort_id },
    impersonatedBy,
  );
  const base = (env.frontendUrl || 'https://enterprise.colaberry.ai').replace(/\/$/, '');
  return `${base}/portal/view-as#t=${token}`;
}

export async function setPortalAccess(enrollmentId: string, enabled: boolean) {
  const enrollment = await Enrollment.findByPk(enrollmentId);
  if (!enrollment) return null;

  await enrollment.update({ portal_enabled: enabled });

  // When enabling portal access, remove the lead from all active campaigns
  if (enabled) {
    await removeLeadFromAllCampaigns(enrollment.email);
  }

  return enrollment;
}

async function removeLeadFromAllCampaigns(email: string) {
  const lead = await Lead.findOne({ where: { email: email.toLowerCase().trim() } });
  if (!lead) return;

  const activeCampaignLeads = await CampaignLead.findAll({
    where: {
      lead_id: lead.id,
      status: { [Op.in]: ['enrolled', 'active'] },
    },
  });

  for (const cl of activeCampaignLeads) {
    // Cancel pending scheduled emails for this lead in this campaign. The reason matches the
    // outcome written to campaign_leads on the next line, so the two agree.
    await cancelScheduledMessagesWhere(
      { campaign_id: cl.campaign_id, lead_id: lead.id },
      'converted_to_student',
      { statuses: ['pending'] },
    );
    await cl.update({ status: 'removed', outcome: 'converted_to_student' } as any);
  }
}
