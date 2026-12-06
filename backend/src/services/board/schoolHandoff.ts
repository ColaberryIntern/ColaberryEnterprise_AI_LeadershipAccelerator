/**
 * SYNAPSE School sign-in handoff (SE1.1, CC-20261205-sch1). Ali, 2026-12-05: "When they login to the VS Code, they must
 * login just like they would need to login when they go on the website. When you stay logged in, you can access."
 *
 * Flow:
 *   1. SYNAPSE makes a secret `state` (32-96 hex; it never leaves the student's machine except to this API) and calls
 *      start(email, state). Only for an ENTITLED student (schoolAccess.ts) does this create a handoff row and send the
 *      portal's own magic-link email (participantService.requestMagicLink) with next=/portal/synapse/connect/<handoff id>
 *      (a path segment: safeNextPath accepts no query string). Everyone else gets the identical answer and no email.
 *   2. The student clicks the link. The portal signs them in to the WEBSITE exactly as always; the connect page then calls
 *      approve(handoffId, portalEmail) with that portal session. Approval needs the portal email to be the started email,
 *      inside the window, once. It returns a one-time CODE to that browser only, which sends it to the student's own VS
 *      Code (vscode://ali-local.tab-board/auth?code=...) and also shows it to type in if the redirect is blocked.
 *   3. SYNAPSE trades code + state for a board session (exchange). Both must match the same row.
 *
 * Why no "poll by state" (plan audit cycle 1): a poll that returns a session to whoever holds the state lets an attacker
 * start a sign-in with a victim's email and their own state, then receive the victim's session the moment the victim
 * clicks the email. Here the code exists only in the clicking person's browser, and the attacker's state is useless
 * without it; the victim's own VS Code holds a different state, so a code for someone else's row is refused.
 *
 * Code: 8 characters from an unambiguous alphabet, stored as an HMAC, valid CODE_TTL_MS after approval, MAX_ATTEMPTS wrong
 * tries, single use (one conditional UPDATE). 5 minutes rather than the spec's 90 s, because the fallback is typing it.
 * State: stored only as an HMAC, so a database read cannot be replayed into a session.
 *
 * Flooding: at most MAX_EMAILS_PER_WINDOW sign-in emails per address per 10 minutes, counted in the database; past that the
 * route answers exactly as if an email were sent, so the cap reveals nothing either.
 *
 * Failure: a store error throws to the route, which answers 503 and logs it; every transition is one conditional UPDATE,
 * so nothing half-approves or double-issues. Retry is the student's: "send the email again" restarts with a new state.
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { sequelize } from '../../config/database';
import { env } from '../../config/env';
import { SESSION_TTL_DAYS, normalizeEmail, sqlBoardSessionStore, type BoardSessionStore } from './boardSessionService';

export const WINDOW_MS = 30 * 60 * 1000;
export const CODE_TTL_MS = 5 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
/** At most this many sign-in emails per address per EMAIL_WINDOW_MS, counted in the database (survives restarts and replicas). */
export const MAX_EMAILS_PER_WINDOW = 3;
export const EMAIL_WINDOW_MS = 10 * 60 * 1000;
/** The JWT outlives any session row; the row (sliding, revocable) is the real clock. See verifyBoardToken. */
export const SCHOOL_JWT_DAYS = 400;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const STATE_RE = /^[0-9a-f]{32,96}$/;
export const CODE_RE = /^[A-HJKMNP-Z2-9]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

const hmac = (label: string, v: string) => crypto.createHmac('sha256', env.jwtSecret).update(label + v).digest('hex');
export const hashState = (state: string): string => hmac('school-state:', state);
export const hashCode = (code: string): string => hmac('school-code:', code);
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function newCode(): string {
  let out = '';
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  return out;
}

export interface HandoffRow { id: string; email: string; code_hash: string | null; attempts: number }

export interface HandoffStore {
  /** Handoffs started for this email since `since` (each one sent an email). */
  countSince(email: string, since: Date): Promise<number>;
  /** Inserts a new handoff; null when this state was already started (ON CONFLICT DO NOTHING). */
  insert(row: { email: string; state_hash: string; expires_at: Date }): Promise<string | null>;
  /** Sets approved_at + code IFF the row is this email's, unapproved, unused and inside the window. */
  approve(id: string, email: string, codeHash: string, now: Date): Promise<boolean>;
  /** The approved, unused row for this state whose code is still live, or null. */
  pending(stateHash: string, now: Date, codeTtlMs: number): Promise<HandoffRow | null>;
  /** Counts a wrong code. */
  fail(id: string): Promise<void>;
  /** Marks used IFF still unused; true when this call used it. */
  use(id: string, now: Date): Promise<boolean>;
}

export type StartOutcome = 'sent' | 'refused' | 'throttled' | 'invalid' | 'failed';

export interface StartDeps {
  isEntitled(email: string): Promise<boolean>;
  sendMagicLink(email: string, next: string): Promise<boolean>;
}

/** The magic link's `next` for a handoff: a bare /portal/ path, which safeNextPath keeps. */
export const connectPath = (handoffId: string): string => `/portal/synapse/connect/${handoffId}`;

export async function startSchoolSignIn(rawEmail: string, state: string, deps: StartDeps, store: HandoffStore = sqlHandoffStore,
  now = Date.now()): Promise<StartOutcome> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email) || !STATE_RE.test(String(state))) return 'invalid';
  if (!(await deps.isEntitled(email))) return 'refused';
  // Email flooding cap (plan audit cycle 2): without it, a stream of fresh states could mail one inbox thousands of times.
  if ((await store.countSince(email, new Date(now - EMAIL_WINDOW_MS))) >= MAX_EMAILS_PER_WINDOW) return 'throttled';
  const id = await store.insert({ email, state_hash: hashState(state), expires_at: new Date(now + WINDOW_MS) });
  if (!id) return 'sent'; // the same state was already started: the first email stands, nothing is sent twice
  return (await deps.sendMagicLink(email, connectPath(id))) ? 'sent' : 'failed';
}

/** Portal side. The one-time code for this browser, or null when the handoff is not this person's or no longer open. */
export async function approveSchoolHandoff(handoffId: string, portalEmail: string, store: HandoffStore = sqlHandoffStore,
  now = Date.now()): Promise<{ code: string } | null> {
  if (!UUID_RE.test(String(handoffId))) return null;
  const email = normalizeEmail(portalEmail);
  if (!EMAIL_RE.test(email)) return null;
  const code = newCode();
  return (await store.approve(handoffId, email, hashCode(code), new Date(now))) ? { code } : null;
}

export type ExchangeResult = { token: string; email: string; expiresAt: string } | null;

/** Board side. A session for the right code + state, once; null for any refusal (the route answers one sentence for all). */
export async function exchangeSchoolCode(state: string, rawCode: string, store: HandoffStore = sqlHandoffStore,
  sessions: Pick<BoardSessionStore, 'insertSession'> = sqlBoardSessionStore, now = Date.now()): Promise<ExchangeResult> {
  const code = String(rawCode ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  if (!STATE_RE.test(String(state)) || !CODE_RE.test(code)) return null;
  const row = await store.pending(hashState(state), new Date(now), CODE_TTL_MS);
  if (!row || !row.code_hash || row.attempts >= MAX_ATTEMPTS) return null;
  if (!sameHash(row.code_hash, hashCode(code))) { await store.fail(row.id); return null; }
  if (!(await store.use(row.id, new Date(now)))) return null;
  const expires = new Date(now + SESSION_TTL_DAYS * 86400e3);
  const id = await sessions.insertSession({ email: row.email, expires_at: expires });
  const token = jwt.sign({ sub: id, email: row.email, role: 'board' }, env.jwtSecret, { expiresIn: `${SCHOOL_JWT_DAYS}d` });
  return { token, email: row.email, expiresAt: expires.toISOString() };
}

export const sqlHandoffStore: HandoffStore = {
  async countSince(email, since) {
    const [rows] = await sequelize.query(`SELECT COUNT(*)::text AS n FROM board_school_handoffs WHERE email = :email AND created_at > :since`,
      { replacements: { email, since } });
    return Number((rows as Array<{ n: string }>)[0]?.n || 0);
  },
  async insert(row) {
    const [rows] = await sequelize.query(
      `INSERT INTO board_school_handoffs (email, state_hash, expires_at) VALUES (:email, :hash, :exp)
       ON CONFLICT (state_hash) DO NOTHING RETURNING id`,
      { replacements: { email: row.email, hash: row.state_hash, exp: row.expires_at } });
    const r = (rows as Array<{ id: string }>)[0];
    return r ? String(r.id) : null;
  },
  async approve(id, email, codeHash, now) {
    const [rows] = await sequelize.query(
      `UPDATE board_school_handoffs SET approved_at = :now, code_hash = :code
        WHERE id = :id AND email = :email AND approved_at IS NULL AND used_at IS NULL AND expires_at > :now RETURNING id`,
      { replacements: { id, email, code: codeHash, now } });
    return (rows as unknown[]).length === 1;
  },
  async pending(stateHash, now, codeTtlMs) {
    const [rows] = await sequelize.query(
      `SELECT id, email, code_hash, attempts FROM board_school_handoffs
        WHERE state_hash = :hash AND used_at IS NULL AND approved_at IS NOT NULL AND approved_at > :cutoff LIMIT 1`,
      { replacements: { hash: stateHash, cutoff: new Date(now.getTime() - codeTtlMs) } });
    const r = (rows as Array<HandoffRow>)[0];
    return r ? { id: String(r.id), email: String(r.email), code_hash: r.code_hash, attempts: Number(r.attempts) } : null;
  },
  async fail(id) { await sequelize.query(`UPDATE board_school_handoffs SET attempts = attempts + 1 WHERE id = :id`, { replacements: { id } }); },
  async use(id, now) {
    const [rows] = await sequelize.query(`UPDATE board_school_handoffs SET used_at = :now WHERE id = :id AND used_at IS NULL AND attempts < :max RETURNING id`,
      { replacements: { id, now, max: MAX_ATTEMPTS } }); // atomic cap: parallel wrong guesses past 5 still lock the code
    return (rows as unknown[]).length === 1;
  },
};
