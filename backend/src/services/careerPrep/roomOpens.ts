import { sequelize } from '../../config/database';
import { centralDate } from './readiness';

/**
 * Career Prep: which days a student opened the room (prep_room_opens). Written when the room loads its
 * dashboard, so no new client call exists to forget. Before this, a student who opened the room and left
 * looked the same as one who never came, and the usage report could not tell the two apart.
 *
 * IDEMPOTENT: one row per (student, Central date). Opening again the same day only moves last_at forward
 * (GREATEST, so a late or retried write never moves it back); first_at is never rewritten.
 * Failure: the caller logs and carries on. A lost open never blocks the room, and nothing retries it.
 */
export async function recordRoomOpen(enrollmentId: string, now = new Date()): Promise<void> {
  await sequelize.query(
    `INSERT INTO prep_room_opens (enrollment_id, date, first_at, last_at) VALUES (:e, :d, :now, :now)
     ON CONFLICT (enrollment_id, date) DO UPDATE SET last_at = GREATEST(prep_room_opens.last_at, EXCLUDED.last_at)`,
    { replacements: { e: enrollmentId, d: centralDate(now), now } });
}
