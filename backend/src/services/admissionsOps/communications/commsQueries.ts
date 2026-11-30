/**
 * The Communications screen's reads (AO7.2), from this platform's database. READ ONLY: SELECTs with bound replacements.
 *
 * Channels that ARE readable here (production 2026-11-29, last 90 days):
 *   communication_logs   what this platform sent: email (Mandrill, SMTP), GHL texts, Synthflow calls. Outbound only.
 *   room_messages        the AI staff's DM conversations with students (Reese, Dara), both directions.
 * Not readable: GHL conversation history (no v2 read; the key held is another sub-account), Gmail (no company mailbox
 * connected, M0 Q4 A), Zendesk (not connected), WhatsApp (announcements only; no group access is assumed).
 *
 * A thread is a person: a lead id when the platform knows one, otherwise the enrollment id. Thread refs are
 * `lead-<id>` or `enr-<uuid>` (never the `lead:` subject-key form, which only the identity builders construct).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { AI_STAFF_EMAILS } from '../support/supportQueries';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

export type ThreadRef = { kind: 'lead'; id: number } | { kind: 'enrollment'; id: string };
export function parseThreadRef(ref: string): ThreadRef | null {
  const l = /^lead-(\d{1,12})$/.exec(ref);
  if (l) return { kind: 'lead', id: Number(l[1]) };
  const e = /^enr-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(ref);
  return e ? { kind: 'enrollment', id: e[1].toLowerCase() } : null;
}

/** Every message the platform can read, one row each, as a CTE body. :since bounds both channels. */
const MESSAGES = `
  SELECT cl.lead_id, NULL::uuid AS enrollment_id, cl.created_at AS at, cl.channel::text AS channel, 'outbound' AS direction,
         COALESCE(cl.provider, 'platform') AS provider, cl.subject, cl.body, cl.status::text AS status
    FROM communication_logs cl
   WHERE cl.lead_id IS NOT NULL AND cl.delivery_mode = 'live' AND cl.created_at >= :since
  UNION ALL
  SELECT st.lead_id, st.id AS enrollment_id, m.created_at AS at, 'dm' AS channel,
         CASE WHEN m.enrollment_id = st.id THEN 'inbound' ELSE 'outbound' END AS direction,
         CASE WHEN m.enrollment_id = st.id THEN 'student' ELSE m.sender_name END AS provider, NULL AS subject, m.content AS body, 'sent' AS status
    FROM room_messages m
    JOIN community_rooms r ON r.id = m.room_id AND r.room_type = 'dm'
    JOIN LATERAL (SELECT e.id, e.lead_id FROM room_memberships rm JOIN enrollments e ON e.id = rm.enrollment_id
                   WHERE rm.room_id = r.id AND LOWER(COALESCE(e.email, '')) NOT IN (:staff) ORDER BY rm.joined_at ASC NULLS LAST LIMIT 1) st ON TRUE
   WHERE m.deleted_at IS NULL AND m.created_at >= :since
     AND EXISTS (SELECT 1 FROM room_memberships s JOIN enrollments se ON se.id = s.enrollment_id WHERE s.room_id = r.id AND LOWER(COALESCE(se.email, '')) IN (:staff))`;

export interface InboxRow { ref: string; lead_id: number | null; enrollment_id: string | null; name: string | null; last_at: Date | string; messages: number; channels: string[]; last_direction: string }
export async function readInbox(since: Date, limit = 100): Promise<InboxRow[]> {
  return select<InboxRow>(`
    WITH msg AS (${MESSAGES}),
    keyed AS (SELECT COALESCE('lead-' || msg.lead_id::text, 'enr-' || msg.enrollment_id::text) AS ref, msg.* FROM msg),
    last AS (SELECT DISTINCT ON (ref) ref, direction AS last_direction FROM keyed ORDER BY ref, at DESC)
    SELECT k.ref, MAX(k.lead_id) AS lead_id, (ARRAY_AGG(k.enrollment_id::text) FILTER (WHERE k.enrollment_id IS NOT NULL))[1] AS enrollment_id,
           COALESCE(MAX(l.name), MAX(e.full_name)) AS name, MAX(k.at) AS last_at, COUNT(*)::int AS messages,
           ARRAY_AGG(DISTINCT k.channel) AS channels, MAX(last.last_direction) AS last_direction
      FROM keyed k JOIN last ON last.ref = k.ref
      LEFT JOIN leads l ON l.id = k.lead_id
      LEFT JOIN enrollments e ON e.id = k.enrollment_id
     GROUP BY k.ref ORDER BY MAX(k.at) DESC LIMIT :limit`, { since, staff: AI_STAFF_EMAILS, limit });
}

export interface MessageRow { lead_id: number | null; enrollment_id: string | null; at: Date | string; channel: string; direction: string; provider: string; subject: string | null; body: string | null; status: string }
export async function readThread(ref: ThreadRef, since: Date): Promise<MessageRow[]> {
  // A lead's thread includes the DMs of any enrollment carrying that lead; an enrollment's thread is its own messages
  // (plus its lead's, when it has one).
  const where = ref.kind === 'lead'
    ? 'msg.lead_id = :id'
    : 'msg.enrollment_id = CAST(:id AS uuid) OR msg.lead_id = (SELECT lead_id FROM enrollments WHERE id = CAST(:id AS uuid))';
  return select<MessageRow>(`WITH msg AS (${MESSAGES}) SELECT * FROM msg WHERE ${where} ORDER BY msg.at ASC LIMIT 500`, { since, staff: AI_STAFF_EMAILS, id: ref.id });
}

export interface PersonRow { lead_id: number | null; enrollment_id: string | null; name: string | null; email: string | null; phone: string | null }
export async function readPerson(ref: ThreadRef): Promise<PersonRow | null> {
  const rows = ref.kind === 'lead'
    ? await select<PersonRow>(`SELECT l.id AS lead_id, (SELECT e.id FROM enrollments e WHERE e.lead_id = l.id ORDER BY e.created_at DESC LIMIT 1) AS enrollment_id,
         l.name, l.email, l.phone FROM leads l WHERE l.id = :id`, { id: ref.id })
    : await select<PersonRow>(`SELECT e.lead_id, e.id AS enrollment_id, e.full_name AS name, e.email, e.phone FROM enrollments e WHERE e.id = CAST(:id AS uuid)`, { id: ref.id });
  return rows[0] ?? null;
}

/** Opt-outs and revoked consent that apply to this person, by lead id, email or phone. */
export interface OptOutRow { channel: string; source: string; at: Date | string }
export async function readOptOuts(p: PersonRow): Promise<OptOutRow[]> {
  return select<OptOutRow>(`
    SELECT u.channel::text AS channel, 'unsubscribe' AS source, u.created_at AS at FROM unsubscribe_events u WHERE u.lead_id = :lead
    UNION ALL
    SELECT 'email', 'preference', cp.updated_at FROM communication_preferences cp WHERE cp.lead_id = :lead AND cp.email_allowed IS FALSE
    UNION ALL
    SELECT 'sms', 'preference', cp.updated_at FROM communication_preferences cp WHERE cp.lead_id = :lead AND cp.sms_allowed IS FALSE
    UNION ALL
    SELECT 'voice', 'preference', cp.updated_at FROM communication_preferences cp WHERE cp.lead_id = :lead AND cp.voice_allowed IS FALSE
    UNION ALL
    SELECT c.channel::text, 'consent revoked', COALESCE(c.revoked_at, c.captured_at) FROM consent_records c
     WHERE c.status::text = 'revoked' AND ((c.subject_type::text = 'lead' AND c.subject_id = :leadText)
        OR (c.subject_type::text = 'email' AND LOWER(c.subject_id) = :email) OR (c.subject_type::text = 'phone' AND c.subject_id = :phone))`,
  { lead: p.lead_id ?? -1, leadText: p.lead_id === null ? '' : String(p.lead_id), email: (p.email ?? '').trim().toLowerCase() || '\u0000', phone: (p.phone ?? '').trim() || '\u0000' });
}
