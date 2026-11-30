/**
 * The Support screen's reads (AO7.1), from this platform's database. READ ONLY: SELECTs with bound replacements, typed
 * at the call site. Registered as a READER in writerPairTripwires.test.ts (it reads payment_status, never writes it).
 *
 * Tickets: there is no Zendesk read (Zendesk is not connected). The internal tickets that ARE about a student are the
 * AI staff's DM conversations: type student_support (Reese) and curriculum_support (Dara), each keyed to a DM room.
 * The student is the room member who is not the AI staff member (production 2026-11-29: every open one has exactly two
 * members). A ticket whose room has no such member is still listed, with no student.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

/** The AI staff whose DM rooms carry student tickets; their own enrollment is never "the student". */
export const AI_STAFF_EMAILS = ['reese@colaberry.com', 'dara@colaberry.com'];
export const SUPPORT_TICKET_TYPES = ['student_support', 'curriculum_support'];

export interface TicketRow {
  id: string; ticket_number: number; title: string; type: string; status: string; priority: string; created_at: Date | string;
  assigned_to_type: string | null; enrollment_id: string | null; full_name: string | null;
}
export async function readOpenTickets(): Promise<TicketRow[]> {
  return select<TicketRow>(`
    SELECT t.id, t.ticket_number, t.title, t.type::text AS type, t.status::text AS status, t.priority::text AS priority, t.created_at,
           t.assigned_to_type::text AS assigned_to_type, s.enrollment_id, s.full_name
      FROM tickets t
      LEFT JOIN LATERAL (
        SELECT e.id AS enrollment_id, e.full_name FROM room_memberships rm JOIN enrollments e ON e.id = rm.enrollment_id
         WHERE t.entity_type = 'community_room' AND rm.room_id::text = t.entity_id AND LOWER(COALESCE(e.email, '')) NOT IN (:staff)
         ORDER BY rm.joined_at ASC NULLS LAST LIMIT 1) s ON TRUE
     WHERE t.type::text IN (:types) AND t.status::text NOT IN ('done', 'cancelled')
     ORDER BY t.created_at ASC LIMIT 200`, { staff: AI_STAFF_EMAILS, types: SUPPORT_TICKET_TYPES });
}

/** The three records the paid-without-access check reads for one enrollment. No card or bank column is selected. */
export interface AccessRow {
  enrollment_id: string; full_name: string | null; payment_status: string | null; status: string | null; portal_enabled: boolean | null;
  paysimple_charge: boolean; comp: boolean;
}
const ACCESS_SELECT = `
  SELECT e.id AS enrollment_id, e.full_name, e.payment_status::text AS payment_status, e.status::text AS status, e.portal_enabled,
         (EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.plan <> 'comp' AND s.paysimple_payment_id IS NOT NULL)
           OR (e.paysimple_payment_id IS NOT NULL AND e.payment_mode = 'live')) AS paysimple_charge,
         EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.plan = 'comp') AS comp
    FROM enrollments e`;

export async function readAccess(enrollmentIds: string[]): Promise<AccessRow[]> {
  if (!enrollmentIds.length) return [];
  return select<AccessRow>(`${ACCESS_SELECT} WHERE e.id IN (:ids)`, { ids: enrollmentIds });
}

/** Paid in the last 90 days, not withdrawn, portal access not on: the students the check exists for (exact count, up
 *  to 50 listed, oldest first). Production 2026-11-29: 14. */
export async function readPaidWithoutAccess(since: Date): Promise<{ count: number; rows: AccessRow[] }> {
  const where = `e.payment_status = 'paid' AND e.status::text <> 'withdrawn' AND e.portal_enabled IS NOT TRUE AND COALESCE(e.enrolled_at, e.created_at) >= :since`;
  const [c] = await select<{ n: number }>(`SELECT COUNT(*)::int AS n FROM enrollments e WHERE ${where}`, { since });
  const rows = await select<AccessRow>(`${ACCESS_SELECT} WHERE ${where} ORDER BY COALESCE(e.enrolled_at, e.created_at) ASC LIMIT 50`, { since });
  return { count: c?.n ?? 0, rows };
}
