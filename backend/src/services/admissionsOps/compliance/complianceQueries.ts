/**
 * Compliance reads (AO7.3), from this platform's database. READ ONLY: SELECTs with bound replacements.
 *
 * Workforce invoices: there is no workforce-invoice sheet read (Google Sheets is not connected), and no field marks a
 * student as workforce funded. What the platform DOES hold is every enrollment paid by invoice and its payment status
 * (production 2026-11-29: 42 not withdrawn, 2 not yet paid). Those are listed as invoiced enrollments, labeled as such.
 * Letter facts: the student, their cohort, and their recorded attendance (attendance_records joined to live_sessions).
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

export interface InvoiceRow { enrollment_id: string; full_name: string | null; company: string | null; payment_status: string; invoiced_on: string }
/** Invoiced enrollments, unpaid first then oldest first, up to 100. */
export async function readInvoices(): Promise<InvoiceRow[]> {
  return select<InvoiceRow>(`
    SELECT e.id AS enrollment_id, e.full_name, e.company, e.payment_status::text AS payment_status, COALESCE(e.enrolled_at, e.created_at)::date::text AS invoiced_on
      FROM enrollments e WHERE e.payment_method::text = 'invoice' AND e.status::text <> 'withdrawn'
     ORDER BY (e.payment_status::text = 'paid') ASC, COALESCE(e.enrolled_at, e.created_at) ASC LIMIT 100`, {});
}

export interface LetterFacts { enrollment_id: string; full_name: string | null; program: string | null; attended: number; sessions: number; start_date: string | null; end_date: string | null }
/** Recorded attendance only (a session with no record is not counted either way); null when no such enrollment. */
export async function readLetterFacts(enrollmentId: string): Promise<LetterFacts | null> {
  const rows = await select<LetterFacts>(`
    SELECT e.id AS enrollment_id, e.full_name, c.name AS program,
           COUNT(a.id) FILTER (WHERE a.status::text IN ('present', 'late'))::int AS attended, COUNT(a.id)::int AS sessions,
           MIN(ls.session_date)::text AS start_date, MAX(ls.session_date)::text AS end_date
      FROM enrollments e
      LEFT JOIN cohorts c ON c.id = e.cohort_id
      LEFT JOIN attendance_records a ON a.enrollment_id = e.id
      LEFT JOIN live_sessions ls ON ls.id = a.session_id
     WHERE e.id = CAST(:id AS uuid)
     GROUP BY e.id, e.full_name, c.name`, { id: enrollmentId });
  return rows[0] ?? null;
}

export async function readNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await select<{ id: string; full_name: string | null }>(`SELECT e.id, e.full_name FROM enrollments e WHERE e.id IN (:ids)`, { ids });
  return new Map(rows.map((r) => [r.id, r.full_name?.trim() || 'Unnamed']));
}
