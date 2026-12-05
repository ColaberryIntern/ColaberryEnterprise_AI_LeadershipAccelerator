import { sequelize } from '../../config/database';
import { ensureCampusActivitySchema } from '../../db/ensureCampusActivitySchema';

/**
 * Writers for the campus activity log (ensureCampusActivitySchema.ts explains the tables). Both writes are idempotent:
 *  - tour progress upserts on (enrollment_id, tour) and keeps the furthest stop with GREATEST, so the same step sent twice, or an
 *    older step arriving late, changes nothing; finished_at is set once and never cleared;
 *  - a booking upserts on the calendar event id, so a retried or double-clicked booking writes one row; a cancel only marks it.
 * FAILURE: a database error propagates to the caller. The booking route treats the log as best-effort (the meeting is already on
 * the calendar, which is the record) and logs the failure; the tour route answers 500 and the browser simply tries the next step.
 */
export type CampusTour = 'member' | 'explorer' | 'business';
export interface TourStep { tour: CampusTour; stop: number; total: number; finished: boolean }

export async function recordTourStep(enrollmentId: string, s: TourStep): Promise<void> {
  await ensureCampusActivitySchema();
  await sequelize.query(
    `INSERT INTO campus_tour_progress (enrollment_id, tour, furthest_stop, total_stops, finished_at)
     VALUES (:enrollmentId, :tour, :stop, :total, CASE WHEN :finished THEN NOW() ELSE NULL END)
     ON CONFLICT (enrollment_id, tour) DO UPDATE SET
       furthest_stop = GREATEST(campus_tour_progress.furthest_stop, EXCLUDED.furthest_stop),
       total_stops = EXCLUDED.total_stops,
       finished_at = COALESCE(campus_tour_progress.finished_at, EXCLUDED.finished_at),
       updated_at = NOW()`,
    { replacements: { enrollmentId, tour: s.tour, stop: s.stop, total: s.total, finished: s.finished } },
  );
}

/** The tours this learner has finished, from the server record (so "toured" follows them to a new device). */
export async function readFinishedTours(enrollmentId: string): Promise<CampusTour[]> {
  await ensureCampusActivitySchema();
  const [rows] = await sequelize.query(
    `SELECT tour FROM campus_tour_progress WHERE enrollment_id = :enrollmentId AND finished_at IS NOT NULL ORDER BY tour`,
    { replacements: { enrollmentId } },
  );
  return (rows as { tour: string }[]).map((r) => r.tour).filter((t): t is CampusTour => t === 'member' || t === 'explorer' || t === 'business');
}

/**
 * One campus guidance event (Aleem's principle 5). Append-only and idempotent on the browser-minted event id: the same event sent
 * twice writes one row. FAILURE: a database error propagates; the route answers 500 and the browser drops the event (telemetry is
 * never retried in a loop and never blocks the learner).
 */
export interface GuidanceEvent {
  eventId: string; event: string; surface: string;
  tour: CampusTour | null; stop: number | null; total: number | null; source: string | null;
}

export async function recordGuidanceEvent(enrollmentId: string, e: GuidanceEvent): Promise<void> {
  await ensureCampusActivitySchema();
  await sequelize.query(
    `INSERT INTO campus_guidance_events (event_id, enrollment_id, event, surface, tour, stop, total, source)
     VALUES (:eventId, :enrollmentId, :event, :surface, :tour, :stop, :total, :source)
     ON CONFLICT (event_id) DO NOTHING`,
    { replacements: { eventId: e.eventId, enrollmentId, event: e.event, surface: e.surface, tour: e.tour, stop: e.stop, total: e.total, source: e.source } },
  );
}

export interface BookingLog { eventId: string; enrollmentId: string; startsAt: string; topic: string | null }

export async function recordAdmissionsBooking(b: BookingLog): Promise<void> {
  await ensureCampusActivitySchema();
  await sequelize.query(
    `INSERT INTO campus_admissions_bookings (calendar_event_id, enrollment_id, starts_at, topic)
     VALUES (:eventId, :enrollmentId, :startsAt, :topic)
     ON CONFLICT (calendar_event_id) DO NOTHING`,
    { replacements: { eventId: b.eventId, enrollmentId: b.enrollmentId, startsAt: b.startsAt, topic: b.topic } },
  );
}

export async function recordAdmissionsCancel(eventId: string): Promise<void> {
  await ensureCampusActivitySchema();
  await sequelize.query(
    `UPDATE campus_admissions_bookings SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, NOW())
      WHERE calendar_event_id = :eventId`,
    { replacements: { eventId } },
  );
}
