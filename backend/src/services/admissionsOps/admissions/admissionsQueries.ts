/**
 * The Admissions screen's reads (AO6.1), all from this platform's database. READ ONLY: SELECTs with bound replacements,
 * typed at the call site. GHL opportunities are NOT read here: nothing in this repo reads them, and the key we hold
 * belongs to a different GHL sub-account than the one Open House leads land in (see admissionsOverview.ts).
 * No enrollment_type or tier (the free-account ratchet). It reads payment_status = 'paid' and is registered as a
 * READER in writerPairTripwires.test.ts.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const PERIOD = `(CAST(:startsOn AS date)::timestamp AT TIME ZONE 'America/Chicago')`;
const PERIOD_END = `((CAST(:endsOn AS date) + 1)::timestamp AT TIME ZONE 'America/Chicago')`;

/** Stage counts on the platform's own hand-kept sales pipeline (the Pipeline page's data). campaign_test leads excluded. */
export interface StageRow { stage: string; n: number }
export function readPipelineStages(): Promise<StageRow[]> {
  return select<StageRow>(`
    SELECT COALESCE(NULLIF(l.pipeline_stage, ''), 'new_lead') AS stage, COUNT(*)::int AS n
      FROM leads l
     WHERE COALESCE(l.source, '') <> 'campaign_test'
     GROUP BY 1`, {});
}

/** Revenue recorded on the enrollments the funnel counts as paid in the period (amount_paid, which PaySimple verifies). */
export async function readPaidRevenue(startsOn: string, endsOn: string): Promise<{ total: number; enrollments: number }> {
  const [row] = await select<{ total: string | number | null; enrollments: number }>(`
    SELECT COALESCE(SUM(e.amount_paid), 0) AS total, COUNT(*)::int AS enrollments
      FROM enrollments e
     WHERE e.payment_status = 'paid'
       AND COALESCE(e.enrolled_at, e.created_at) >= ${PERIOD} AND COALESCE(e.enrolled_at, e.created_at) < ${PERIOD_END}`, { startsOn, endsOn });
  return { total: Number(row?.total ?? 0), enrollments: row?.enrollments ?? 0 };
}

/** Follow-up appointments still scheduled and due by the horizon, with each lead's last recorded contact. */
export interface FollowUpRow {
  appointment_id: string; lead_id: number; name: string | null; email: string | null; due_at: Date | string; title: string | null;
  last_at: Date | string | null; last_channel: string | null; last_gist: string | null;
}
export function readFollowUps(horizon: Date): Promise<FollowUpRow[]> {
  return select<FollowUpRow>(`
    SELECT a.id AS appointment_id, a.lead_id, l.name, l.email, a.scheduled_at AS due_at, a.title,
           c.at AS last_at, c.channel AS last_channel, c.gist AS last_gist
      FROM appointments a
      JOIN leads l ON l.id = a.lead_id
      LEFT JOIN LATERAL (
        SELECT at, channel, gist FROM (
          SELECT act.created_at AS at, act.type::text AS channel, COALESCE(NULLIF(act.subject, ''), LEFT(act.body, 140)) AS gist
            FROM activities act WHERE act.lead_id = a.lead_id AND act.type::text IN ('call', 'email_sent', 'sms', 'meeting', 'note')
          UNION ALL
          SELECT cl.created_at, cl.channel::text, COALESCE(NULLIF(cl.subject, ''), LEFT(cl.body, 140))
            FROM communication_logs cl WHERE cl.lead_id = a.lead_id
        ) x ORDER BY at DESC LIMIT 1
      ) c ON TRUE
     WHERE a.type::text = 'follow_up' AND a.status::text = 'scheduled' AND a.scheduled_at <= :horizon
     ORDER BY c.at ASC NULLS FIRST, a.scheduled_at ASC
     LIMIT 200`, { horizon });
}

/** Open House registrations per event (the last few events), and how many of those registrants later paid. */
export interface OpenHouseRow { event_id: string; registered: number; linked: number; paid_after: number; first_registered: Date | string }
export function readOpenHouse(): Promise<OpenHouseRow[]> {
  return select<OpenHouseRow>(`
    SELECT r.event_id, COUNT(*)::int AS registered, COUNT(r.enrollment_id)::int AS linked,
           COUNT(*) FILTER (WHERE e.payment_status = 'paid' AND COALESCE(e.enrolled_at, e.created_at) >= r.created_at)::int AS paid_after,
           MIN(r.created_at) AS first_registered
      FROM open_house_registrations r
      LEFT JOIN enrollments e ON e.id = r.enrollment_id
     GROUP BY r.event_id
     ORDER BY MIN(r.created_at) DESC
     LIMIT 6`, {});
}
