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

export type Admission = { ok: true; id: string; refNo: string } | { ok: false; reason: 'MockInProgress' | 'DailyLimit' };

/**
 * Count and insert under one lock per student, so simultaneous requests cannot both see "none in flight"
 * and "under the daily limit". Pure SQL in one transaction; no network I/O while the lock is held.
 */
export async function admitRequest(r: { enrollmentId: string; interviewId: string | null; questions: string[]; phone: string; perDay: number }): Promise<Admission> {
  return sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: `voice-phone-mock:${r.enrollmentId}` }, transaction });
    const [n] = await sequelize.query<{ active: number; today: number }>(
      `SELECT COUNT(*) FILTER (WHERE status IN ('requested','dialing','in_call'))::int AS active,
              COUNT(*) FILTER (WHERE status <> 'refused' AND created_at > NOW() - INTERVAL '24 hours')::int AS today
         FROM voice_phone_mocks WHERE enrollment_id = :e`, { replacements: { e: r.enrollmentId }, type: QueryTypes.SELECT, transaction });
    if ((n?.active ?? 0) > 0) return { ok: false, reason: 'MockInProgress' } as const;
    if ((n?.today ?? 0) >= r.perDay) return { ok: false, reason: 'DailyLimit' } as const;
    const [row] = await sequelize.query<{ id: string; ref_no: string }>(
      `INSERT INTO voice_phone_mocks (tenant_id, enrollment_id, interview_id, questions, phone_restricted, consent_at, status)
       VALUES (:t, :e, :i, CAST(:q AS jsonb), :p, NOW(), 'requested') RETURNING id, ref_no::text AS ref_no`,
      { replacements: { t: MOCK_TENANT_ID, e: r.enrollmentId, i: r.interviewId, q: JSON.stringify(r.questions), p: r.phone }, type: QueryTypes.SELECT, transaction });
    return { ok: true, id: row.id, refNo: row.ref_no } as const;
  });
}

/** The phone on the student's own enrollment record: the only number a mock may call. */
export async function phoneOnFile(enrollmentId: string): Promise<string | null> {
  const [r] = await sel<{ phone: string | null }>('SELECT phone FROM enrollments WHERE id = :e', { e: enrollmentId });
  return r?.phone ?? null;
}

/** After the dial attempt the number is never needed again (the carrier has it): clear it whatever the outcome. */
export const clearPhone = (id: string) => run('UPDATE voice_phone_mocks SET phone_restricted = NULL, updated_at = NOW() WHERE id = :id', { id });

/**
 * Bounded sweep (runs with the voice sweep): a request still waiting or dialing after STALE_MINUTES is failed
 * and its number cleared (a restart or an unanswered unknown dispatch); transcripts and coaching older than
 * KEEP_DAYS are removed for every student, not only ones who come back. Returns what it changed.
 */
export const STALE_MINUTES = 15;
export async function sweepPhoneMocks(): Promise<{ stale: number; purged: number }> {
  const [, a] = await sequelize.query(
    `UPDATE voice_phone_mocks SET status = 'failed', error_class = COALESCE(error_class, 'stale'), phone_restricted = NULL, updated_at = NOW()
      WHERE status IN ('requested','dialing') AND created_at < NOW() - INTERVAL '${STALE_MINUTES} minutes'`) as [unknown, { rowCount?: number } | number];
  const [, b] = await sequelize.query(
    `UPDATE voice_phone_mocks SET transcript = NULL, coaching = NULL, updated_at = NOW()
      WHERE created_at < NOW() - INTERVAL '${KEEP_DAYS} days' AND (transcript IS NOT NULL OR coaching IS NOT NULL)`) as [unknown, { rowCount?: number } | number];
  const n = (x: { rowCount?: number } | number) => (typeof x === 'number' ? x : x?.rowCount ?? 0);
  return { stale: n(a), purged: n(b) };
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

/**
 * A NUMBER where anyone said stop on any of our direct calls in the last 30 days, found by the destination
 * fingerprint the reservations keep (never the number itself).
 */
export async function destinationOptedOut(destinationHash: string): Promise<boolean> {
  const [r] = await sel<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM voice_dial_reservations d JOIN voice_calls c ON c.id = d.call_id
      WHERE d.destination_hash = :h AND c.state_reason = 'caller_opt_out' AND d.created_at > NOW() - INTERVAL '30 days'`, { h: destinationHash });
  return (r?.n ?? 0) > 0;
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
