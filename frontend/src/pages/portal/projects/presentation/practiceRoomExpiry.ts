/**
 * RND-42 (CC-20261222-r7k2). Mirrors backend services/presentation/practiceBookingExpiry.ts:
 * a practice room whose end (or start, with no end) is more than a day past, with no take
 * recorded in it, is not a room. The server already reports no session for it; this is the
 * second line of defense for a stale payload in an open tab. A room that has a take stays,
 * as history.
 */
export const PRACTICE_ROOM_GRACE_MS = 24 * 60 * 60 * 1000;

export function isExpiredUnusedRoom(
  session: { startAt: string | null; endAt: string | null; recordings?: unknown[] },
  now: number = Date.now(),
): boolean {
  const end = Date.parse(session.endAt || session.startAt || '');
  if (!Number.isFinite(end) || end + PRACTICE_ROOM_GRACE_MS >= now) return false;
  return (session.recordings || []).length === 0;
}
