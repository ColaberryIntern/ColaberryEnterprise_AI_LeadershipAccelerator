/**
 * RND-42 (CC-20261222-r7k2): when a practice room's time has passed, it is no longer a room.
 *
 * What went wrong: a booking counted as dead only when cancelled, removed or rejected
 * (RoomBooking.isDeadBooking), never when its end time had passed. A learner whose
 * rehearsal date went by kept the old room on PREP-3; about a month later Zoom deletes the
 * meeting, Record shows "Invalid meeting ID", and the panel never offered a new booking
 * (a learner report, 17 Dec 2026). Rebooking also reused the open attempt, whose booking
 * idempotency key hands back the same old booking.
 *
 * The rule here: a practice booking has EXPIRED once its end (or its start, when no end
 * is stored) is more than GRACE in the past. The grace is a day, not minutes, because a
 * take reaches us after the room closes: 2-4 minutes usually, 47 minutes the slowest one
 * measured on production. A day keeps a slow take from ever arriving at a panel that has
 * already moved on.
 *
 * An expired booking that HAS a recording is history, not a dead end: the panel keeps
 * showing that take. Only an expired booking with no recording at all reads as "no room".
 *
 * Pure except attemptHasRecordings, which reads through the model (never raw SQL: suites
 * in this folder mock models only).
 */
export const PRACTICE_BOOKING_GRACE_MS = 24 * 60 * 60 * 1000;

type When = Date | string | null | undefined;
export interface BookingTimes { start_at?: When; end_at?: When }

const ms = (v: When): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

/** True when the booking's time ended more than a day ago. Unknown times never expire. */
export function practiceBookingExpired(booking: BookingTimes | null | undefined, now: number = Date.now()): boolean {
  if (!booking) return false;
  const end = ms(booking.end_at) ?? ms(booking.start_at);
  return end !== null && end + PRACTICE_BOOKING_GRACE_MS < now;
}

/** Any recording row at all (ingested or still processing) means the room was used. */
export async function attemptHasRecordings(attemptId: string): Promise<boolean> {
  const { default: PresentationRecording } = await import('../../models/PresentationRecording');
  const rows = await PresentationRecording.findAll({ where: { attempt_id: attemptId }, attributes: ['id'], limit: 1 });
  return rows.length > 0;
}

/** An expired booking nobody recorded in: the learner has no room and must be offered a new one. */
export async function isExpiredUnusedBooking(
  booking: BookingTimes | null | undefined,
  attemptId: string,
  now: number = Date.now(),
): Promise<boolean> {
  if (!practiceBookingExpired(booking, now)) return false;
  return !(await attemptHasRecordings(attemptId));
}
