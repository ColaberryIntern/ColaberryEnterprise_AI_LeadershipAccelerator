import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { STOP_AFTER_DAYS, type UnsentClass } from './recapNudgeRules';

/**
 * Data access for the recap nudge (WL1.4). Schema: db/ensureWeeklyLiveRecapSchema.ts.
 *
 * weekly_live_recap_nudges holds one row per (class, day we chased it). That row is both the
 * history the rules read and the idempotency key: the primary key makes a second run on the same
 * day a no-op, so a restart, a double cron tick or a manual rerun cannot send a second email.
 *
 * The claim is taken BEFORE the mail goes out and given back if the send throws, which is the same
 * order buzzWatchStore uses. Losing a claim costs one duplicate at worst; keeping a claim after a
 * failed send costs the reminder entirely, and silence is the defect this whole feature exists for.
 */

/**
 * Every class in the chase window with no recap delivered, newest last.
 *
 * "Delivered" means at least one weekly_live_recap_sends row reached 'sent'. A queued or failed row
 * is not a delivery, so a send that fell over still shows up here and gets chased again.
 */
export async function unsentClasses(today: string): Promise<UnsentClass[]> {
  return sequelize.query<UnsentClass>(
    `SELECT s.id AS "sessionId",
            to_char(s.session_date, 'YYYY-MM-DD') AS date,
            s.title,
            (SELECT COUNT(*)::int FROM session_guests g
              WHERE g.session_id = s.id AND NOT g.awaiting_class) AS attendees,
            (r.session_id IS NOT NULL) AS drafted,
            (SELECT COUNT(*)::int FROM weekly_live_recap_nudges n WHERE n.session_id = s.id) AS nudges,
            (SELECT to_char(MAX(n.nudge_date), 'YYYY-MM-DD') FROM weekly_live_recap_nudges n
              WHERE n.session_id = s.id) AS "lastNudgedOn"
       FROM live_sessions s
       LEFT JOIN weekly_live_recaps r ON r.session_id = s.id
      WHERE s.session_date >= CAST(:today AS date) - CAST(:window AS integer)
        AND s.session_date < CAST(:today AS date)
        AND NOT EXISTS (
          SELECT 1 FROM weekly_live_recap_sends x
           WHERE x.session_id = s.id AND x.status = 'sent')
      ORDER BY s.session_date`,
    { replacements: { today, window: STOP_AFTER_DAYS }, type: QueryTypes.SELECT },
  );
}

/**
 * Claim today's nudge for each class. Returns the ids actually claimed by this caller, which is
 * every id on a first run and none of them on a rerun the same day.
 */
export async function claimNudges(sessionIds: string[], today: string): Promise<string[]> {
  if (sessionIds.length === 0) return [];
  // NOT an array cast. Sequelize expands a replacement array into a comma separated list of
  // literals, so casting it to a Postgres array produces a syntax error. That is what the
  // Postgres tier caught on 2026-12-10 after every local test passed: the suite covering this
  // skips without a database. `IN (:ids)` is the expansion Sequelize actually makes. Selecting
  // from live_sessions also means an id that does not exist claims nothing, rather than failing
  // the whole insert on the foreign key.
  const rows = await sequelize.query<{ session_id: string }>(
    `INSERT INTO weekly_live_recap_nudges (session_id, nudge_date)
     SELECT s.id, CAST(:today AS date) FROM live_sessions s WHERE s.id IN (:ids)
     ON CONFLICT (session_id, nudge_date) DO NOTHING
     RETURNING session_id`,
    { replacements: { ids: sessionIds, today }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => r.session_id);
}

/** Give today's claims back so the next run tries the email again. Only ever deletes today's rows. */
export async function releaseNudges(sessionIds: string[], today: string): Promise<void> {
  if (sessionIds.length === 0) return;
  await sequelize.query(
    `DELETE FROM weekly_live_recap_nudges
      WHERE nudge_date = CAST(:today AS date)
        AND session_id IN (:ids)`,
    { replacements: { ids: sessionIds, today } },
  );
}
