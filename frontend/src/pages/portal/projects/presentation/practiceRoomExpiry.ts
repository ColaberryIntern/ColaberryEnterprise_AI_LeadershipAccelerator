/**
 * RND-42 (CC-20261222-r7k2). Mirrors backend services/presentation/practiceBookingExpiry.ts:
 * a practice room whose end (or start, with no end) is more than a day past, with no take
 * recorded in it, is not a room. The server already reports no session for it; this is the
 * second line of defense for a stale payload in an open tab. A room that has a take stays,
 * as history.
 */
export const PRACTICE_ROOM_GRACE_MS = 24 * 60 * 60 * 1000;

type RoomTimes = { startAt: string | null; endAt: string | null };

/**
 * Whether the room's time (its end, or its start with no end) is more than a day past.
 * An unknown or unreadable time is never past, so a room is never hidden on bad data.
 */
export function isPastRoom(session: RoomTimes, now: number = Date.now()): boolean {
  const end = Date.parse(session.endAt || session.startAt || '');
  return Number.isFinite(end) && end + PRACTICE_ROOM_GRACE_MS < now;
}

export function isExpiredUnusedRoom(
  session: RoomTimes & { recordings?: unknown[] },
  now: number = Date.now(),
): boolean {
  return isPastRoom(session, now) && (session.recordings || []).length === 0;
}
