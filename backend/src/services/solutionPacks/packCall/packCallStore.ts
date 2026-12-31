import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import {
  CALLS_PER_IP_DAY, CALLS_PER_NUMBER_24H, CALLS_PER_SESSION, CODE_TTL_MINUTES, CODES_PER_IP_HOUR, CODES_PER_NUMBER_HOUR,
  CODES_PER_SESSION_HOUR, DIALING_STALE_MINUTES,
} from './packCallConfig';

/**
 * solution_pack_calls rows (SP1.10): one "Call me now" request, from the texted code to the dial. The number is
 * written once (phone_restricted), read only by the code check and the dial path, and cleared after the dial attempt,
 * on any failure, and on expiry. Counting always uses phone_hash (the gateway's keyed hash), never the number.
 *
 * Every limit is counted and the row changed under ONE advisory lock in ONE transaction, so two simultaneous clicks
 * cannot both pass a count. Volume is a handful of rows a day, so a single lock key per step is cheap.
 * Lazy expiry: each step first expires the session's own stale rows (a code older than CODE_TTL_MINUTES, a dial older
 * than DIALING_STALE_MINUTES); sweepPackCalls does the same for everyone (runs with the voice sweep).
 * Errors propagate: the service fails closed on them.
 */
export const STATUSES = ['code_sent', 'verified', 'dialing', 'ended', 'failed', 'refused', 'expired'] as const;
export type PackCallStatus = (typeof STATUSES)[number];

export interface CallRow { id: string; refNo: string; status: PackCallStatus; phone: string | null; verifyAttempts: number; callId: string | null }
export type CodeRefusal = 'SessionLimit' | 'IpLimit' | 'NumberLimit' | 'AlreadyCalled';
export type DialRefusal = 'CallInProgress' | 'NotVerified' | 'AlreadyCalled' | 'NumberLimit' | 'IpLimit' | 'DailyLimit';

export interface PackCallStore {
  admitCode(r: { sessionId: string; packSlug: string; phone: string; phoneHash: string; ipHash: string | null }): Promise<{ ok: true; id: string } | { ok: false; reason: CodeRefusal }>;
  /** The session's newest live row (code_sent, verified or dialing), after lazy expiry; null when none. */
  current(sessionId: string): Promise<CallRow | null>;
  wrongCode(id: string, max: number): Promise<{ attempts: number; refused: boolean }>;
  markVerified(id: string): Promise<boolean>;
  claimDial(r: { id: string; sessionId: string; ipHash: string | null; dailyCap: number }): Promise<{ ok: true } | { ok: false; reason: DialRefusal }>;
  markDialed(id: string, callId: string): Promise<void>;
  markEnded(id: string, status: 'failed' | 'refused' | 'ended', errorClass: string | null): Promise<void>;
  clearPhone(id: string): Promise<void>;
}

type Opts = { transaction?: Transaction };
const sel = <T extends object>(sql: string, replacements: Record<string, unknown>, o: Opts = {}) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, ...o });
const run = async (sql: string, replacements: Record<string, unknown>, o: Opts = {}): Promise<void> => { await sequelize.query(sql, { replacements, ...o }); };
const lock = (key: string, transaction: Transaction) => sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:k))', { replacements: { k: key }, transaction });

const EXPIRE_WHERE = `((status IN ('code_sent','verified') AND created_at < NOW() - INTERVAL '${CODE_TTL_MINUTES} minutes')
   OR (status = 'dialing' AND created_at < NOW() - INTERVAL '${DIALING_STALE_MINUTES} minutes'))`;
export const EXPIRE_SQL = `UPDATE solution_pack_calls SET phone_restricted = NULL, updated_at = NOW(),
  status = CASE WHEN status = 'dialing' THEN 'ended' ELSE 'expired' END WHERE ${EXPIRE_WHERE}`;
const expireSession = (sessionId: string, o: Opts = {}) => run(`${EXPIRE_SQL} AND session_id = :s`, { s: sessionId }, o);

export const CODE_COUNTS_SQL = `SELECT
  COUNT(*) FILTER (WHERE session_id = :s AND created_at > NOW() - INTERVAL '1 hour')::int AS session_hour,
  COUNT(*) FILTER (WHERE ip_hash IS NOT DISTINCT FROM :ip AND created_at > NOW() - INTERVAL '1 hour')::int AS ip_hour,
  COUNT(*) FILTER (WHERE phone_hash = :h AND created_at > NOW() - INTERVAL '1 hour')::int AS number_hour,
  COUNT(*) FILTER (WHERE session_id = :s AND status IN ('dialing','ended'))::int AS session_calls
FROM solution_pack_calls WHERE created_at > NOW() - INTERVAL '1 hour' OR (session_id = :s AND status IN ('dialing','ended'))`;

export const DIAL_COUNTS_SQL = `SELECT
  COUNT(*) FILTER (WHERE session_id = :s AND status IN ('dialing','ended') AND id <> :id)::int AS session_calls,
  COUNT(*) FILTER (WHERE phone_hash = :h AND status IN ('dialing','ended') AND created_at > NOW() - INTERVAL '24 hours')::int AS number_day,
  COUNT(*) FILTER (WHERE ip_hash IS NOT DISTINCT FROM :ip AND status IN ('dialing','ended') AND created_at > NOW() - INTERVAL '24 hours')::int AS ip_day,
  COUNT(*) FILTER (WHERE status IN ('dialing','ended')
    AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago'))::int AS today
FROM solution_pack_calls WHERE created_at > NOW() - INTERVAL '24 hours' OR session_id = :s`;

async function admitCode(r: Parameters<PackCallStore['admitCode']>[0]): ReturnType<PackCallStore['admitCode']> {
  return sequelize.transaction(async (transaction) => {
    await lock('solution-pack-call-code', transaction);
    await expireSession(r.sessionId, { transaction });
    const [n] = await sel<{ session_hour: number; ip_hour: number; number_hour: number; session_calls: number }>(CODE_COUNTS_SQL, { s: r.sessionId, ip: r.ipHash, h: r.phoneHash }, { transaction });
    if ((n?.session_calls ?? 0) >= CALLS_PER_SESSION) return { ok: false, reason: 'AlreadyCalled' } as const;
    if ((n?.session_hour ?? 0) >= CODES_PER_SESSION_HOUR) return { ok: false, reason: 'SessionLimit' } as const;
    if ((n?.ip_hour ?? 0) >= CODES_PER_IP_HOUR) return { ok: false, reason: 'IpLimit' } as const;
    if ((n?.number_hour ?? 0) >= CODES_PER_NUMBER_HOUR) return { ok: false, reason: 'NumberLimit' } as const;
    // A new code replaces the session's earlier one: only the newest row can be checked or dialed.
    await run("UPDATE solution_pack_calls SET status = 'expired', phone_restricted = NULL, updated_at = NOW() WHERE session_id = :s AND status IN ('code_sent','verified')", { s: r.sessionId }, { transaction });
    const [row] = await sel<{ id: string }>(
      `INSERT INTO solution_pack_calls (session_id, pack_slug, phone_hash, phone_restricted, ip_hash, status, consent_at)
       VALUES (:s, :slug, :h, :p, :ip, 'code_sent', NOW()) RETURNING id`,
      { s: r.sessionId, slug: r.packSlug, h: r.phoneHash, p: r.phone, ip: r.ipHash }, { transaction });
    return { ok: true, id: row.id } as const;
  });
}

async function claimDial(r: Parameters<PackCallStore['claimDial']>[0]): ReturnType<PackCallStore['claimDial']> {
  return sequelize.transaction(async (transaction) => {
    await lock('solution-pack-call-dial', transaction);
    await expireSession(r.sessionId, { transaction });
    const [row] = await sel<{ status: PackCallStatus; phone_hash: string }>('SELECT status, phone_hash FROM solution_pack_calls WHERE id = :id AND session_id = :s', { id: r.id, s: r.sessionId }, { transaction });
    if (row?.status === 'dialing') return { ok: false, reason: 'CallInProgress' } as const;
    if (row?.status !== 'verified') return { ok: false, reason: 'NotVerified' } as const;
    const [n] = await sel<{ session_calls: number; number_day: number; ip_day: number; today: number }>(DIAL_COUNTS_SQL, { s: r.sessionId, id: r.id, h: row.phone_hash, ip: r.ipHash }, { transaction });
    const refuse = (n?.session_calls ?? 0) >= CALLS_PER_SESSION ? 'AlreadyCalled' : (n?.number_day ?? 0) >= CALLS_PER_NUMBER_24H ? 'NumberLimit'
      : (n?.ip_day ?? 0) >= CALLS_PER_IP_DAY ? 'IpLimit' : (n?.today ?? 0) >= r.dailyCap ? 'DailyLimit' : null;
    if (refuse) return { ok: false, reason: refuse } as const;
    // The dial's IP is the one that counts toward CALLS_PER_IP_DAY from now on (the code may have come from another).
    await run("UPDATE solution_pack_calls SET status = 'dialing', ip_hash = COALESCE(:ip, ip_hash), updated_at = NOW() WHERE id = :id AND status = 'verified'", { id: r.id, ip: r.ipHash }, { transaction });
    return { ok: true } as const;
  });
}

export const sequelizePackCallStore: PackCallStore = {
  admitCode,
  async current(sessionId) {
    await expireSession(sessionId);
    const [r] = await sel<{ id: string; ref_no: string; status: PackCallStatus; phone_restricted: string | null; verify_attempts: number; call_id: string | null }>(
      `SELECT id, ref_no::text AS ref_no, status, phone_restricted, verify_attempts, call_id FROM solution_pack_calls
        WHERE session_id = :s AND status IN ('code_sent','verified','dialing') ORDER BY created_at DESC LIMIT 1`, { s: sessionId });
    return r ? { id: r.id, refNo: r.ref_no, status: r.status, phone: r.phone_restricted, verifyAttempts: Number(r.verify_attempts), callId: r.call_id } : null;
  },
  async wrongCode(id, max) {
    const [r] = await sel<{ verify_attempts: number; status: string }>(
      `UPDATE solution_pack_calls SET verify_attempts = verify_attempts + 1, updated_at = NOW(),
         status = CASE WHEN verify_attempts + 1 >= :max THEN 'refused' ELSE status END,
         error_class = CASE WHEN verify_attempts + 1 >= :max THEN 'TooManyAttempts' ELSE error_class END,
         phone_restricted = CASE WHEN verify_attempts + 1 >= :max THEN NULL ELSE phone_restricted END
       WHERE id = :id AND status = 'code_sent' RETURNING verify_attempts, status`, { id, max });
    return { attempts: Number(r?.verify_attempts ?? max), refused: !r || r.status === 'refused' };
  },
  async markVerified(id) {
    const rows = await sel<{ id: string }>("UPDATE solution_pack_calls SET status = 'verified', verified_at = NOW(), updated_at = NOW() WHERE id = :id AND status = 'code_sent' RETURNING id", { id });
    return rows.length === 1;
  },
  claimDial,
  markDialed: (id, callId) => run('UPDATE solution_pack_calls SET call_id = :c, dialed_at = NOW(), updated_at = NOW() WHERE id = :id', { id, c: callId }),
  markEnded: (id, status, errorClass) => run(
    "UPDATE solution_pack_calls SET status = :st, error_class = :ec, phone_restricted = NULL, updated_at = NOW() WHERE id = :id AND status IN ('code_sent','verified','dialing')",
    { id, st: status, ec: errorClass }),
  clearPhone: (id) => run('UPDATE solution_pack_calls SET phone_restricted = NULL, updated_at = NOW() WHERE id = :id', { id }),
};

/** The dial path's only read of the number: the row must be claimed for dialing and not yet dialed. */
export async function phoneForRef(refNo: string): Promise<string | null> {
  if (!/^\d{1,6}$/.test(refNo)) return null;
  const [r] = await sel<{ p: string | null }>("SELECT phone_restricted AS p FROM solution_pack_calls WHERE ref_no = CAST(:n AS bigint) AND status = 'dialing' AND call_id IS NULL", { n: refNo });
  return r?.p ?? null;
}

/** Consent counts only for a row the visitor consented on AND verified with the texted code. */
export async function consentGiven(refNo: string): Promise<boolean> {
  if (!/^\d{1,6}$/.test(refNo)) return false;
  const [r] = await sel<{ ok: boolean }>(
    "SELECT (consent_at IS NOT NULL AND verified_at IS NOT NULL) AS ok FROM solution_pack_calls WHERE ref_no = CAST(:n AS bigint) AND status = 'dialing'", { n: refNo });
  return Boolean(r?.ok);
}

/** Expire stale codes and end stale dials for every session, clearing their numbers. Returns how many rows changed. */
export async function sweepPackCalls(): Promise<number> {
  const [, meta] = await sequelize.query(EXPIRE_SQL) as [unknown, { rowCount?: number } | number];
  return typeof meta === 'number' ? meta : meta?.rowCount ?? 0;
}
