/**
 * joinLink.ts: one short link per cohort that always opens its current class.
 *
 * `/join/<code>` can go in a meeting invitation, on a slide, or be read out loud, and it keeps
 * working for the next class in the series. The code lives in the cohort's `settings_json.join_code`.
 * It only resolves to the public check-in page, so knowing it grants nothing that page does not.
 */
import { QueryTypes } from 'sequelize';
import { classWindowAt } from '../classCheckinWindow';

const CODE_SHAPE = /^[a-z0-9][a-z0-9-]{1,39}$/;

export interface JoinSessionRow { id: string; session_date: string; start_time: string; end_time: string | null; status: string }

/** Pure: the class that is on or coming up next; if every class is over, the last one. `rows` oldest first. */
export function pickJoinSession(rows: JoinSessionRow[], now: Date): string | null {
  const open = rows.find((r) => classWindowAt({
    sessionDate: r.session_date, startTime: r.start_time, endTime: r.end_time, status: r.status, now,
  }) !== 'ended');
  return (open ?? rows[rows.length - 1])?.id ?? null;
}

export async function resolveJoinCode(rawCode: string, now: Date = new Date()): Promise<string | null> {
  const code = String(rawCode || '').trim().toLowerCase();
  if (!CODE_SHAPE.test(code)) return null;
  const { sequelize } = await import('../../config/database');
  const rows = await sequelize.query<JoinSessionRow>(
    `SELECT s.id, s.session_date::text AS session_date, s.start_time, s.end_time, s.status
       FROM live_sessions s JOIN cohorts c ON c.id = s.cohort_id
      WHERE LOWER(c.settings_json->>'join_code') = :code AND s.status <> 'cancelled'
      ORDER BY s.session_date, s.start_time LIMIT 200`,
    { replacements: { code }, type: QueryTypes.SELECT },
  );
  return pickJoinSession(rows, now);
}
