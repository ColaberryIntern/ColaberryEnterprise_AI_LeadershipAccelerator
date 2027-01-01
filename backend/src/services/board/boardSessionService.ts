import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';

/**
 * Tab Board sign-in: the person types their work email in VS Code, Enterprise emails them a 6-digit code, they type it
 * back. No browser, no portal page (Ali, 2026-11-30: "don't you just need their email... take out the redundancy").
 * The code is what proves they own that inbox; an email alone would let anyone sign in as anyone (including the approver).
 *
 *   start(email, state)        if the email is known to Enterprise, store HMAC(code) bound to that email + the board's
 *                               state, valid 10 minutes, and email the code. The answer never says whether the email is
 *                               known (no account probing). At most MAX_CODES_PER_WINDOW codes per email per 10 minutes.
 *   verify(email, code, state) the newest unused, unexpired code for that email + state; MAX_ATTEMPTS wrong tries burn it.
 *                               Right code: it is used up and a board_sessions row is created. The token names that row and
 *                               carries role 'board', which every admin and participant guard already refuses.
 *
 * Every board call re-checks the session row (revocable, expiring).
 */
export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const MAX_CODES_PER_WINDOW = 3;
export const SESSION_TTL_DAYS = 30;
const TOUCH_EVERY_MS = 10 * 60 * 1000;
const STATE_RE = /^[0-9a-f]{32,96}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

export interface BoardSessionStore {
  countCodesSince(email: string, since: Date): Promise<number>;
  insertCode(row: { email: string; state: string; code_hash: string; expires_at: Date }): Promise<void>;
  /** The newest unused, unexpired code for this email + state, or null. */
  latestCode(email: string, state: string): Promise<{ id: string; code_hash: string; attempts: number } | null>;
  /** Count a wrong try; returns the new attempt count. */
  failCode(id: string): Promise<number>;
  /** Mark used IFF still unused; true when this call used it (single use under concurrency). */
  useCode(id: string): Promise<boolean>;
  insertSession(row: { email: string; expires_at: Date }): Promise<string>;
  loadSession(id: string): Promise<{ email: string; expires_at: Date; revoked_at: Date | null; last_seen_at: Date | null } | null>;
  touchSession(id: string): Promise<void>;
  revokeSession(id: string): Promise<void>;
}

const hashCode = (code: string) => crypto.createHmac('sha256', env.jwtSecret).update('board-code:' + code).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const normalizeEmail = (e: unknown) => String(e ?? '').trim().toLowerCase();

export type SendCode = (email: string, code: string) => Promise<boolean>;

/**
 * Starts a sign-in. Returns 'sent' | 'unknown' | 'throttled' | 'failed'. The ROUTE answers the same thing for 'sent' and
 * 'unknown' so a caller cannot learn which emails have accounts; the distinction exists for logs and tests.
 */
export async function startSignIn(rawEmail: string, state: string, isKnown: (email: string) => Promise<boolean>, send: SendCode,
  store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()): Promise<'sent' | 'unknown' | 'throttled' | 'failed' | 'invalid'> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email) || !STATE_RE.test(String(state))) return 'invalid';
  if (!(await isKnown(email))) return 'unknown';
  if ((await store.countCodesSince(email, new Date(now - CODE_TTL_MS))) >= MAX_CODES_PER_WINDOW) return 'throttled';
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await store.insertCode({ email, state, code_hash: hashCode(code), expires_at: new Date(now + CODE_TTL_MS) });
  return (await send(email, code)) ? 'sent' : 'failed';
}

/** Trades a right code for a session token; null for any refusal (no code, wrong, too many tries, wrong state, reused). */
export async function verifySignIn(rawEmail: string, code: string, state: string, store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()):
  Promise<{ token: string; email: string; expiresAt: string } | null> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(String(code)) || !STATE_RE.test(String(state))) return null;
  const row = await store.latestCode(email, state);
  if (!row || row.attempts >= MAX_ATTEMPTS) return null;
  if (!sameHash(row.code_hash, hashCode(code))) { await store.failCode(row.id); return null; }
  if (!(await store.useCode(row.id))) return null;
  const expires = new Date(now + SESSION_TTL_DAYS * 86400e3);
  const id = await store.insertSession({ email, expires_at: expires });
  const token = jwt.sign({ sub: id, email, role: 'board' }, env.jwtSecret, { expiresIn: `${SESSION_TTL_DAYS}d` });
  return { token, email, expiresAt: expires.toISOString() };
}

/** The signed-in board behind a token, or null (bad signature, not a board token, unknown/revoked/expired session). */
export async function verifyBoardToken(token: string, store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()):
  Promise<{ email: string; sessionId: string } | null> {
  let payload: any;
  // The session row decides how long a sign-in lives (30 days from its last use, revocable), not the token's own exp.
  // Until 2027-01 the token's fixed 30-day exp (400 for School) signed every board out 30 days after sign-in even while
  // the row slid forward: Ali's board dropped its token on 2026-12-31, four seconds after its last touch. The signature,
  // role, sub, row, expiry and email checks below all still apply.
  try { payload = jwt.verify(token, env.jwtSecret, { ignoreExpiration: true }); } catch { return null; }
  if (!payload || payload.role !== 'board' || typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub) || typeof payload.email !== 'string') return null;
  const s = await store.loadSession(payload.sub);
  if (!s || s.revoked_at || new Date(s.expires_at).getTime() <= now || s.email !== payload.email.toLowerCase()) return null;
  if (!s.last_seen_at || now - new Date(s.last_seen_at).getTime() > TOUCH_EVERY_MS) store.touchSession(payload.sub).catch(() => undefined);
  return { email: s.email, sessionId: payload.sub };
}

export const sqlBoardSessionStore: BoardSessionStore = {
  async countCodesSince(email, since) {
    const [rows] = await sequelize.query(`SELECT COUNT(*)::text AS n FROM board_signin_codes WHERE email = :email AND created_at > :since`, { replacements: { email, since } });
    return Number((rows as Array<{ n: string }>)[0]?.n || 0);
  },
  async insertCode(row) {
    await sequelize.query(`INSERT INTO board_signin_codes (email, state, code_hash, expires_at) VALUES (:email, :state, :hash, :exp)`,
      { replacements: { email: row.email, state: row.state, hash: row.code_hash, exp: row.expires_at } });
  },
  async latestCode(email, state) {
    const [rows] = await sequelize.query(
      `SELECT id, code_hash, attempts FROM board_signin_codes WHERE email = :email AND state = :state AND used_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`, { replacements: { email, state } });
    const r = (rows as Array<{ id: string; code_hash: string; attempts: number }>)[0];
    return r ? { id: String(r.id), code_hash: r.code_hash, attempts: Number(r.attempts) } : null;
  },
  async failCode(id) {
    const [rows] = await sequelize.query(`UPDATE board_signin_codes SET attempts = attempts + 1 WHERE id = :id RETURNING attempts`, { replacements: { id } });
    return Number((rows as Array<{ attempts: number }>)[0]?.attempts || MAX_ATTEMPTS);
  },
  async useCode(id) {
    const [rows] = await sequelize.query(`UPDATE board_signin_codes SET used_at = NOW() WHERE id = :id AND used_at IS NULL RETURNING id`, { replacements: { id } });
    return (rows as unknown[]).length === 1;
  },
  async insertSession(row) {
    const [rows] = await sequelize.query(`INSERT INTO board_sessions (email, expires_at) VALUES (:email, :exp) RETURNING id`,
      { replacements: { email: row.email, exp: row.expires_at } });
    return String((rows as Array<{ id: string }>)[0].id);
  },
  async loadSession(id) {
    const [rows] = await sequelize.query(`SELECT email, expires_at, revoked_at, last_seen_at FROM board_sessions WHERE id = :id`, { replacements: { id } });
    return ((rows as any[])[0] as any) || null;
  },
  // Sliding sign-in (SE1.1, CC-20261205-sch1; Ali M0 Q5): each touch of a live session pushes its end to 30 days from
  // now, so a board used at least once a month never signs out and one idle 30 days does. Never revives a revoked or
  // expired row (verifyBoardToken refuses those before touching), and GREATEST never shortens a session.
  async touchSession(id) {
    await sequelize.query(
      `UPDATE board_sessions SET last_seen_at = NOW(), expires_at = GREATEST(expires_at, NOW() + make_interval(days => :days))
        WHERE id = :id AND revoked_at IS NULL AND expires_at > NOW()`, { replacements: { id, days: SESSION_TTL_DAYS } });
  },
  async revokeSession(id) { await sequelize.query(`UPDATE board_sessions SET revoked_at = NOW() WHERE id = :id AND revoked_at IS NULL`, { replacements: { id } }); },
};
