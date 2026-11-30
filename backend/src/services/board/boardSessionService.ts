import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';

/**
 * Tab Board sign-in, the portal handoff pattern (portalHandoffService) adapted for an editor extension:
 *
 *   1. The person, already signed in on the web (portal magic link or admin login), opens /board/connect. The page calls
 *      POST /api/board/session/handoff with the `state` the extension generated. We store a one-time code bound to that
 *      email and state, valid for 90 seconds.
 *   2. The browser goes to vscode://ali-local.tab-board/auth?state=..&code=.. (a code, never a token, in the URL).
 *   3. The extension posts {code, state} to /api/board/session/exchange. The code is claimed atomically (single use),
 *      the state must match, and a board_sessions row is created. The token names that row and carries role 'board',
 *      which every admin and participant guard already refuses: a board token opens the board API and nothing else.
 *
 * Every board call re-checks the session row (revocable, expiring). Failure modes: unknown, expired, reused or
 * state-mismatched codes are all the same refusal (null), so a caller learns nothing about which it was.
 */
export const HANDOFF_TTL_MS = 90 * 1000;
export const SESSION_TTL_DAYS = 30;
const TOUCH_EVERY_MS = 10 * 60 * 1000;

export interface BoardSessionStore {
  insertCode(row: { code: string; email: string; state: string; expires_at: Date }): Promise<void>;
  /** Atomically mark the code used and return it IFF unused and unexpired; null otherwise. */
  claimCode(code: string): Promise<{ email: string; state: string } | null>;
  insertSession(row: { email: string; expires_at: Date }): Promise<string>;
  loadSession(id: string): Promise<{ email: string; expires_at: Date; revoked_at: Date | null; last_seen_at: Date | null } | null>;
  touchSession(id: string): Promise<void>;
  revokeSession(id: string): Promise<void>;
}

const STATE_RE = /^[0-9a-f]{32,96}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function mintHandoffCode(email: string, state: string, store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()): Promise<string | null> {
  if (!STATE_RE.test(String(state)) || !email) return null;
  const code = crypto.randomBytes(32).toString('hex');
  await store.insertCode({ code, email: email.toLowerCase(), state, expires_at: new Date(now + HANDOFF_TTL_MS) });
  return code;
}

/** Trades a code for a session token. null for any refusal (unknown, expired, reused, wrong state). */
export async function exchangeHandoffCode(code: string, state: string, store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()):
  Promise<{ token: string; email: string; expiresAt: string } | null> {
  if (!/^[0-9a-f]{64}$/.test(String(code)) || !STATE_RE.test(String(state))) return null;
  const claimed = await store.claimCode(code);
  if (!claimed || claimed.state !== state) return null;
  const expires = new Date(now + SESSION_TTL_DAYS * 86400e3);
  const id = await store.insertSession({ email: claimed.email, expires_at: expires });
  const token = jwt.sign({ sub: id, email: claimed.email, role: 'board' }, env.jwtSecret, { expiresIn: `${SESSION_TTL_DAYS}d` });
  return { token, email: claimed.email, expiresAt: expires.toISOString() };
}

/** The signed-in board behind a token, or null (bad signature, not a board token, unknown/revoked/expired session). */
export async function verifyBoardToken(token: string, store: BoardSessionStore = sqlBoardSessionStore, now = Date.now()):
  Promise<{ email: string; sessionId: string } | null> {
  let payload: any;
  try { payload = jwt.verify(token, env.jwtSecret); } catch { return null; }
  if (!payload || payload.role !== 'board' || typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub) || typeof payload.email !== 'string') return null;
  const s = await store.loadSession(payload.sub);
  if (!s || s.revoked_at || new Date(s.expires_at).getTime() <= now || s.email !== payload.email.toLowerCase()) return null;
  if (!s.last_seen_at || now - new Date(s.last_seen_at).getTime() > TOUCH_EVERY_MS) store.touchSession(payload.sub).catch(() => undefined);
  return { email: s.email, sessionId: payload.sub };
}

export const sqlBoardSessionStore: BoardSessionStore = {
  async insertCode(row) {
    await sequelize.query(`INSERT INTO board_handoff_codes (code, email, state, expires_at) VALUES (:code, :email, :state, :exp)`,
      { replacements: { code: row.code, email: row.email, state: row.state, exp: row.expires_at } });
  },
  async claimCode(code) {
    const [rows] = await sequelize.query(
      `UPDATE board_handoff_codes SET used_at = NOW() WHERE code = :code AND used_at IS NULL AND expires_at > NOW() RETURNING email, state`,
      { replacements: { code } });
    const r = (rows as Array<{ email: string; state: string }>)[0];
    return r ? { email: r.email, state: r.state } : null;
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
  async touchSession(id) { await sequelize.query(`UPDATE board_sessions SET last_seen_at = NOW() WHERE id = :id`, { replacements: { id } }); },
  async revokeSession(id) { await sequelize.query(`UPDATE board_sessions SET revoked_at = NOW() WHERE id = :id AND revoked_at IS NULL`, { replacements: { id } }); },
};
