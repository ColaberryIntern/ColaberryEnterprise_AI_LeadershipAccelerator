/**
 * Storage for Open House attendance seen in Zoom (Ali, 2026-12-04: "Zoom-only attendees are
 * treated as missed"). One row per (session, email) for a person matched from the Zoom
 * participant report; FOLLOWUP_PEOPLE_SQL counts these as attended, the same as a platform
 * check-in. Kept in its own module so openHouseFollowup.ts can read it without importing the
 * Zoom client (and without a circular import).
 *
 * The table is created lazily, like the other Open House tables (no migration). Rows are only
 * ever inserted with ON CONFLICT DO NOTHING, so every import is safe to re-run.
 */
import { sequelize } from '../config/database';

export const ZOOM_ATTENDANCE_TABLE = 'open_house_zoom_attendance';

const DDL = `CREATE TABLE IF NOT EXISTS ${ZOOM_ATTENDANCE_TABLE} (
  session_id UUID NOT NULL,
  email_lower TEXT NOT NULL,
  matched_by TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  first_join_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (session_id, email_lower)
)`;

let ensured: Promise<void> | null = null;

/** Create the table once per process. A failure is not cached, so the next call retries. */
export function ensureZoomAttendanceTable(): Promise<void> {
  if (!ensured) {
    ensured = sequelize.query(DDL).then(() => undefined).catch((err) => { ensured = null; throw err; });
  }
  return ensured;
}

/** Test hook. */
export function __resetZoomAttendanceTableForTests(): void { ensured = null; }

export const INSERT_ZOOM_ATTENDANCE_SQL = `INSERT INTO ${ZOOM_ATTENDANCE_TABLE} (session_id, email_lower, matched_by, minutes, first_join_at)
  VALUES (:sid, :email, :matchedBy, :minutes, :joinedAt)
  ON CONFLICT (session_id, email_lower) DO NOTHING`;
