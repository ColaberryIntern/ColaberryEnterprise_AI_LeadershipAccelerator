/**
 * Career Prep phone mock interview (beta): voice_phone_mocks rows. Every query is scoped to one student
 * (enrollment_id) or one call; the phone column is written once at request time, read only by the dial
 * path, and cleared when the call ends or is refused. Transcripts and coaching are kept 30 days.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

export const MOCK_TENANT_ID = '00000000-0000-4000-8000-00000000c9a1';
export const MOCK_PATH = 'career_prep_phone_mock';
export const MOCK_PURPOSE = 'career_prep_phone_mock';
export const KEEP_DAYS = 30;
export const ACTIVE = ['requested', 'dialing', 'in_call'] as const;

export interface MockRow { id: string; ref_no: string; status: string; call_id: string | null; questions: string[]; created_at: string; transcript: string | null; coaching: unknown; error_class: string | null }

const sel = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const run = (sql: string, replacements: Record<string, unknown>) => sequelize.query(sql, { replacements });

export async function countRecent(enrollmentId: string): Promise<{ active: number; today: number }> {
  const [r] = await sel<{ active: number; today: number }>(
    `SELECT COUNT(*) FILTER (WHERE status IN ('requested','dialing','in_call') AND created_at > NOW() - INTERVAL '15 minutes')::int AS active,
            COUNT(*) FILTER (WHERE status NOT IN ('refused') AND created_at > NOW() - INTERVAL '24 hours')::int AS today
       FROM voice_phone_mocks WHERE enrollment_id = :e`, { e: enrollmentId });
  return r ?? { active: 0, today: 0 };
}

export async function insertRequest(r: { enrollmentId: string; interviewId: string | null; questions: string[]; phone: string }): Promise<{ id: string; refNo: string }> {
  const [row] = await sel<{ id: string; ref_no: string }>(
    `INSERT INTO voice_phone_mocks (tenant_id, enrollment_id, interview_id, questions, phone_restricted, consent_at, status)
     VALUES (:t, :e, :i, CAST(:q AS jsonb), :p, NOW(), 'requested') RETURNING id, ref_no::text AS ref_no`,
    { t: MOCK_TENANT_ID, e: r.enrollmentId, i: r.interviewId, q: JSON.stringify(r.questions), p: r.phone });
  return { id: row.id, refNo: row.ref_no };
}

/** The dial path's only read of the number: the request must still be waiting to dial. */
export async function phoneForRef(refNo: string): Promise<string | null> {
  if (!/^\d{1,6}$/.test(refNo)) return null;
  const [r] = await sel<{ p: string | null }>("SELECT phone_restricted AS p FROM voice_phone_mocks WHERE ref_no = CAST(:n AS bigint) AND status = 'requested'", { n: refNo });
  return r?.p ?? null;
}

export async function consentGiven(refNo: string): Promise<boolean> {
  if (!/^\d{1,6}$/.test(refNo)) return false;
  const [r] = await sel<{ ok: boolean }>("SELECT (consent_at IS NOT NULL) AS ok FROM voice_phone_mocks WHERE ref_no = CAST(:n AS bigint) AND status = 'requested'", { n: refNo });
  return Boolean(r?.ok);
}

/** A student who said stop on a mock call is not called again for 30 days. */
export async function optedOutRecently(enrollmentId: string): Promise<boolean> {
  const [r] = await sel<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM voice_phone_mocks m JOIN voice_calls c ON c.id = m.call_id
      WHERE m.enrollment_id = :e AND c.state_reason = 'caller_opt_out' AND m.created_at > NOW() - INTERVAL '30 days'`, { e: enrollmentId });
  return (r?.n ?? 0) > 0;
}

export const markDialing = (id: string, callId: string) => run("UPDATE voice_phone_mocks SET status = 'dialing', call_id = :c, updated_at = NOW() WHERE id = :id AND status = 'requested'", { id, c: callId });

export const markEnded = (id: string, status: 'failed' | 'refused', errorClass: string | null) =>
  run("UPDATE voice_phone_mocks SET status = :s, error_class = :ec, phone_restricted = NULL, updated_at = NOW() WHERE id = :id AND status IN ('requested','dialing','in_call')", { id, s: status, ec: errorClass });

export async function callState(callId: string): Promise<string | null> {
  const [r] = await sel<{ state: string }>('SELECT state FROM voice_calls WHERE id = :c', { c: callId });
  return r?.state ?? null;
}

/** The call ended: the number is cleared whatever happened; a call that never got a transcript is failed. */
export async function callEnded(callId: string, state: string | null): Promise<void> {
  await run(`UPDATE voice_phone_mocks SET phone_restricted = NULL, updated_at = NOW(),
               status = CASE WHEN status IN ('requested','dialing','in_call') AND transcript IS NULL THEN 'failed' ELSE status END,
               error_class = CASE WHEN status IN ('requested','dialing','in_call') AND transcript IS NULL THEN COALESCE(:st, 'ended_without_answer') ELSE error_class END
             WHERE call_id = :c`, { c: callId, st: state && state !== 'completed' ? state : null });
}

export async function saveTranscript(callId: string, transcript: string): Promise<{ id: string; questions: string[] } | null> {
  const rows = await sel<{ id: string; questions: string[] }>(
    `UPDATE voice_phone_mocks SET transcript = :t, status = 'completed', phone_restricted = NULL, updated_at = NOW()
      WHERE call_id = :c AND transcript IS NULL RETURNING id, questions`, { c: callId, t: transcript.slice(0, 20_000) });
  return rows[0] ?? null;
}

export const saveCoaching = (id: string, coaching: unknown) => run('UPDATE voice_phone_mocks SET coaching = CAST(:j AS jsonb), updated_at = NOW() WHERE id = :id', { id, j: JSON.stringify(coaching) });

export async function listForStudent(enrollmentId: string): Promise<MockRow[]> {
  await run(`UPDATE voice_phone_mocks SET transcript = NULL, coaching = NULL WHERE enrollment_id = :e AND created_at < NOW() - INTERVAL '${KEEP_DAYS} days' AND (transcript IS NOT NULL OR coaching IS NOT NULL)`, { e: enrollmentId });
  return sel<MockRow>(
    `SELECT id, ref_no::text AS ref_no, status, call_id, questions, created_at, transcript, coaching, error_class
       FROM voice_phone_mocks WHERE enrollment_id = :e ORDER BY created_at DESC LIMIT 10`, { e: enrollmentId });
}
