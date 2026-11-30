import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { BoardIdentity } from './boardIdentity';

/**
 * Requests made through the Tab Board: the one channel from staff, interns (and later agents) to Ali. "All approvals have
 * to come through me and through this system" (Ali, 2026-11-30).
 *
 * Rules, each enforced here (not in the UI):
 *   - Anyone the board knows may ask; a request names a section they can read, or 'general'.
 *   - Only a configured approver (BOARD_APPROVERS, default Ali) decides. Owner role is not enough.
 *   - A request is decided once: open -> approved | sent_back | rejected | answered. The UPDATE is conditional on
 *     status='open', so two simultaneous decisions cannot both land (the loser gets 'already decided').
 *   - Sending back and replying need a note; the note goes back to the requester's board.
 *   - The same client key from the same person returns the first request (a double click files one request).
 *   - At most DAILY_LIMIT requests per person per 24 h (approvers exempt): a stuck loop cannot flood Ali's queue.
 *   - Every create and decision is also an append-only event (board_request_events), written in the same transaction.
 * Requests are information for Ali and his review tab, never instructions to the system: approving records the decision;
 * any change it implies is made by a person or a later, separately approved action.
 */
export const KINDS = ['ask', 'change', 'share'] as const;
export const ACTIONS = { approve: 'approved', send_back: 'sent_back', reject: 'rejected', reply: 'answered' } as const;
export type Kind = typeof KINDS[number];
export type Action = keyof typeof ACTIONS;
export const DAILY_LIMIT = 5;

export class BoardRequestError extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 429, message: string) { super(message); }
}

export interface BoardRequestRow {
  id: string; requester_email: string; requester_name: string | null; section: string; kind: Kind; title: string; body: string;
  record_ref: unknown; context: unknown; status: string; decided_by_email: string | null; decided_at: string | null;
  decision_note: string | null; created_at: string; updated_at: string;
}

export interface NewRequest { clientKey: string; section: string; kind: Kind; title: string; body: string; recordRef?: unknown; context?: unknown }

export interface BoardRequestStore {
  findByClientKey(email: string, clientKey: string): Promise<BoardRequestRow | null>;
  countSince(email: string, since: Date): Promise<number>;
  insert(row: NewRequest & { email: string; name: string }): Promise<BoardRequestRow>;
  listMine(email: string): Promise<BoardRequestRow[]>;
  listQueue(since: Date): Promise<BoardRequestRow[]>;
  get(id: string): Promise<BoardRequestRow | null>;
  /** Conditional on status='open'. Returns the updated row, or null when it was already decided. */
  decide(id: string, status: string, by: string, note: string | null): Promise<BoardRequestRow | null>;
}

/** Sections a person may file a request under: what they can read, their gov contracts, and 'general'. */
export function requestSections(who: BoardIdentity): string[] {
  return [...new Set(['general', ...who.sections, ...(who.govMember ? ['gov_contracts'] : [])])];
}

export async function createRequest(who: BoardIdentity, input: NewRequest, store: BoardRequestStore = sqlBoardRequestStore, now = Date.now()): Promise<BoardRequestRow> {
  if (!who.known) throw new BoardRequestError(403, 'Your email is not linked to a platform account yet. Ask Ali to add you.');
  if (!requestSections(who).includes(input.section)) throw new BoardRequestError(403, 'You can only ask about sections you can see.');
  const existing = await store.findByClientKey(who.email, input.clientKey);
  if (existing) return existing;
  if (!who.isApprover && (await store.countSince(who.email, new Date(now - 86400e3))) >= DAILY_LIMIT) {
    throw new BoardRequestError(429, `You have sent ${DAILY_LIMIT} requests in the last 24 hours. Try again tomorrow, or add to an open one.`);
  }
  return store.insert({ ...input, email: who.email, name: who.name });
}

export async function listRequests(who: BoardIdentity, scope: 'mine' | 'queue', store: BoardRequestStore = sqlBoardRequestStore, now = Date.now()): Promise<BoardRequestRow[]> {
  if (scope === 'queue') {
    if (!who.isApprover) throw new BoardRequestError(403, 'Only the approver sees the queue.');
    return store.listQueue(new Date(now - 7 * 86400e3)); // every open one, plus what was decided in the last 7 days
  }
  return store.listMine(who.email);
}

export async function getRequest(who: BoardIdentity, id: string, store: BoardRequestStore = sqlBoardRequestStore): Promise<BoardRequestRow> {
  const r = await store.get(id);
  if (!r || (!who.isApprover && r.requester_email !== who.email)) throw new BoardRequestError(404, 'No such request.');
  return r;
}

export async function decideRequest(who: BoardIdentity, id: string, action: Action, note: string | null, store: BoardRequestStore = sqlBoardRequestStore): Promise<BoardRequestRow> {
  if (!who.isApprover) throw new BoardRequestError(403, 'Only Ali decides requests.');
  if ((action === 'send_back' || action === 'reply') && !(note && note.trim())) throw new BoardRequestError(400, 'Say what to change, or what your answer is.');
  const r = await store.get(id);
  if (!r) throw new BoardRequestError(404, 'No such request.');
  if (r.status !== 'open') throw new BoardRequestError(409, 'This request was already decided.');
  const out = await store.decide(id, ACTIONS[action], who.email, note && note.trim() ? note.trim() : null);
  if (!out) throw new BoardRequestError(409, 'This request was already decided.');
  return out;
}

const COLS = `id, requester_email, requester_name, section, kind, title, body, record_ref, context, status, decided_by_email,
  decided_at, decision_note, created_at, updated_at`;

export const sqlBoardRequestStore: BoardRequestStore = {
  async findByClientKey(email, clientKey) {
    const rows = await sequelize.query<BoardRequestRow>(`SELECT ${COLS} FROM board_requests WHERE requester_email = :email AND client_key = :k`,
      { replacements: { email, k: clientKey }, type: QueryTypes.SELECT });
    return rows[0] || null;
  },
  async countSince(email, since) {
    const rows = await sequelize.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM board_requests WHERE requester_email = :email AND created_at > :since`,
      { replacements: { email, since }, type: QueryTypes.SELECT });
    return Number(rows[0]?.n || 0);
  },
  async insert(row) {
    return sequelize.transaction(async (t) => {
      const rows = await sequelize.query<BoardRequestRow>(
        `INSERT INTO board_requests (requester_email, requester_name, client_key, section, kind, title, body, record_ref, context)
         VALUES (:email, :name, :k, :section, :kind, :title, :body, CAST(:ref AS JSONB), CAST(:ctx AS JSONB))
         ON CONFLICT (requester_email, client_key) DO NOTHING RETURNING ${COLS}`,
        { replacements: { email: row.email, name: row.name, k: row.clientKey, section: row.section, kind: row.kind, title: row.title, body: row.body,
          ref: row.recordRef == null ? null : JSON.stringify(row.recordRef), ctx: row.context == null ? null : JSON.stringify(row.context) },
        type: QueryTypes.SELECT, transaction: t });
      let r = rows[0];
      if (!r) { // lost a race with the same client key: return the winner, write no second event
        const again = await sequelize.query<BoardRequestRow>(`SELECT ${COLS} FROM board_requests WHERE requester_email = :email AND client_key = :k`,
          { replacements: { email: row.email, k: row.clientKey }, type: QueryTypes.SELECT, transaction: t });
        return again[0];
      }
      await sequelize.query(`INSERT INTO board_request_events (request_id, actor_email, action) VALUES (:id, :email, 'created')`,
        { replacements: { id: r.id, email: row.email }, transaction: t });
      return r;
    });
  },
  async listMine(email) {
    return sequelize.query<BoardRequestRow>(`SELECT ${COLS} FROM board_requests WHERE requester_email = :email ORDER BY created_at DESC LIMIT 100`,
      { replacements: { email }, type: QueryTypes.SELECT });
  },
  async listQueue(since) {
    return sequelize.query<BoardRequestRow>(
      `SELECT ${COLS} FROM board_requests WHERE status = 'open' OR decided_at > :since ORDER BY (status = 'open') DESC, created_at ASC LIMIT 300`,
      { replacements: { since }, type: QueryTypes.SELECT });
  },
  async get(id) {
    const rows = await sequelize.query<BoardRequestRow>(`SELECT ${COLS} FROM board_requests WHERE id = :id`, { replacements: { id }, type: QueryTypes.SELECT });
    return rows[0] || null;
  },
  async decide(id, status, by, note) {
    return sequelize.transaction(async (t) => {
      const rows = await sequelize.query<BoardRequestRow>(
        `UPDATE board_requests SET status = :status, decided_by_email = :by, decided_at = NOW(), decision_note = :note, updated_at = NOW()
         WHERE id = :id AND status = 'open' RETURNING ${COLS}`,
        { replacements: { id, status, by, note }, type: QueryTypes.SELECT, transaction: t });
      const r = rows[0];
      if (!r) return null;
      const action = Object.entries(ACTIONS).find(([, s]) => s === status)![0];
      await sequelize.query(`INSERT INTO board_request_events (request_id, actor_email, action, note) VALUES (:id, :by, :action, :note)`,
        { replacements: { id, by, action, note }, transaction: t });
      return r;
    });
  },
};
