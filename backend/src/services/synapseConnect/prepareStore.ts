import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Prepare's persistence (SC6.2a): the claim-first job state on connect_contacts and the one card row per contact.
 * Raw SQL with bound replacements, like contactStore.ts; every statement is a single conditional UPDATE or an upsert,
 * so two workers, a double tap or a crashed run can never leave two results.
 *
 * The claim (no separate token column exists): prepare_attempts is bumped by the claim, and every later write for that
 * run is conditional on status = 'preparing' AND prepare_attempts = the attempt it claimed. A run that was reclaimed
 * (stale after STALE_CLAIM_MINUTES) therefore can no longer write: its save and its failure both match zero rows.
 */

export const PREPARE_STATUSES_START = ['confirmed', 'ready', 'prepare_failed'] as const;

export interface CardRow { token: string; expires_at: Date; revision: number; content_hash: string | null }
export interface PrepareJob {
  id: string; correlation_id: string; name: string | null; title: string | null; company: string | null; email: string | null;
  phone: string | null; website: string | null; city: string | null; industry_id: string | null; interests: string[];
  // The event where Ali met them, or null: a standing source ("Printed business card"), a walk or a meeting is how
  // the contact came in, not a place, so it never reaches "Great meeting you at ...".
  private_note: string | null; source_name: string | null; card: CardRow | null;
}
export interface PrepareState { status: string; attempts: number; error_class: string | null; claimed: boolean }
export type RequestOutcome = 'started' | 'already' | 'not_ready' | 'not_found';
export interface PreparedResult {
  fit: unknown;
  card: { token: string; expires_at: Date; revision: number; content_hash: string; greeting: string; met_at: string | null;
    opportunities: unknown[]; more_ways: unknown[]; recipient: unknown; research: unknown; subject: string; body: string };
}

export interface PrepareStore {
  /** Puts a confirmed, ready or failed contact into the queue with a fresh attempt count; not_ready while a send holds the card. */
  request: (id: string) => Promise<RequestOutcome>;
  state: (id: string) => Promise<PrepareState | null>;
  /** Marks failed every run that used its last attempt and then went silent (a crash on attempt `max`). */
  failExhausted: (max: number, staleMinutes: number) => Promise<number>;
  /** Claims the oldest waiting or stale contact; null when there is none. */
  /**
   * Claims one queued contact. A live claim is skipped; a crashed run's claim is retaken once older than staleMinutes;
   * a contact whose last attempt failed waits retryWaitMinutes times the attempts used (after `fail` released it).
   */
  claimNext: (max: number, staleMinutes: number, retryWaitMinutes?: number) => Promise<{ id: string; attempt: number } | null>;
  load: (id: string) => Promise<PrepareJob | null>;
  /**
   * Stores the result and sets ready; false when the claim was lost, or when a send claimed the card after this run
   * started (the card a send is using is never rewritten; the run is dropped and the send decides what happens next).
   */
  save: (id: string, attempt: number, result: PreparedResult) => Promise<boolean>;
  /** Releases the claim with the error class; prepare_failed once `max` attempts are used. */
  fail: (id: string, attempt: number, errorClass: string, max: number) => Promise<'retry' | 'failed' | 'lost'>;
}

type Row = Record<string, unknown>;
const select = async (sql: string, replacements: Row, transaction?: Transaction): Promise<Row[]> =>
  (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as Row[];
const json = (v: unknown): string => JSON.stringify(v);

export const sequelizePrepareStore: PrepareStore = {
  request: async (id) => {
    const hit = await select(
      `UPDATE connect_contacts SET status = 'preparing', prepare_attempts = 0, prepare_claimed_at = NULL, prepare_error = NULL, updated_at = NOW()
       WHERE id = :id AND status IN (:from)
         AND NOT EXISTS (SELECT 1 FROM connect_cards k WHERE k.contact_id = :id AND k.sent_at IS NULL AND k.send_claim IS NOT NULL)
       RETURNING id`, { id, from: [...PREPARE_STATUSES_START] });
    if (hit.length === 1) return 'started';
    const now = await select('SELECT status FROM connect_contacts WHERE id = :id', { id });
    if (now.length === 0) return 'not_found';
    return now[0].status === 'preparing' ? 'already' : 'not_ready';
  },

  state: async (id) => {
    const r = await select('SELECT status, prepare_attempts, prepare_error, prepare_claimed_at FROM connect_contacts WHERE id = :id', { id });
    if (r.length === 0) return null;
    return { status: String(r[0].status), attempts: Number(r[0].prepare_attempts), error_class: (r[0].prepare_error as string | null) ?? null, claimed: r[0].prepare_claimed_at !== null };
  },

  failExhausted: async (max, stale) => (await select(
    `UPDATE connect_contacts SET status = 'prepare_failed', prepare_error = COALESCE(prepare_error, 'StaleClaim'), prepare_claimed_at = NULL, updated_at = NOW()
     WHERE status = 'preparing' AND prepare_attempts >= :max AND prepare_claimed_at < NOW() - make_interval(mins => :stale) RETURNING id`,
    { max, stale })).length,

  claimNext: async (max, stale, wait = 0) => {
    const r = await select(
      `UPDATE connect_contacts SET prepare_claimed_at = NOW(), prepare_attempts = prepare_attempts + 1, updated_at = NOW()
       WHERE id = (SELECT id FROM connect_contacts
                   WHERE status = 'preparing' AND prepare_attempts < :max
                     AND (CASE WHEN prepare_claimed_at IS NOT NULL THEN prepare_claimed_at < NOW() - make_interval(mins => :stale)
                               WHEN prepare_attempts = 0 THEN TRUE
                               ELSE updated_at < NOW() - make_interval(mins => :wait * prepare_attempts) END)
                   ORDER BY updated_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, prepare_attempts`, { max, stale, wait });
    return r.length ? { id: String(r[0].id), attempt: Number(r[0].prepare_attempts) } : null;
  },

  load: async (id) => {
    const r = await select(
      `SELECT c.id, c.correlation_id, c.name, c.title, c.company, c.email, c.phone, c.website, c.city, c.industry_id, c.interests, c.private_note,
              CASE WHEN s.kind = 'event' THEN s.name END AS source_name, k.token, k.expires_at, k.revision, k.content_hash
       FROM connect_contacts c JOIN field_lead_sources s ON s.id = c.field_lead_source_id
       LEFT JOIN connect_cards k ON k.contact_id = c.id WHERE c.id = :id`, { id });
    if (r.length === 0) return null;
    const x = r[0];
    const s = (k: string): string | null => (x[k] as string | null) ?? null;
    return {
      id: String(x.id), correlation_id: String(x.correlation_id), name: s('name'), title: s('title'), company: s('company'), email: s('email'),
      phone: s('phone'), website: s('website'), city: s('city'), industry_id: s('industry_id'),
      interests: Array.isArray(x.interests) ? (x.interests as unknown[]).map(String) : [], private_note: s('private_note'), source_name: s('source_name'),
      card: x.token ? { token: String(x.token), expires_at: new Date(x.expires_at as string), revision: Number(x.revision), content_hash: s('content_hash') } : null,
    };
  },

  // Card row first, then the contact: the same lock order as an email/name edit (contactStore.update), Approve and
  // markSent, so a save and an edit finishing together queue instead of deadlocking.
  save: async (id, attempt, result) => sequelize.transaction(async (transaction) => {
    const held = await select('SELECT send_claim FROM connect_cards WHERE contact_id = :id AND sent_at IS NULL FOR UPDATE', { id }, transaction);
    if (held.some((r) => r.send_claim != null)) return false;
    const owned = await select(
      `UPDATE connect_contacts SET status = 'ready', fit = CAST(:fit AS JSONB), prepare_claimed_at = NULL, prepare_error = NULL, updated_at = NOW()
       WHERE id = :id AND status = 'preparing' AND prepare_attempts = :attempt RETURNING id`, { id, attempt, fit: json(result.fit) }, transaction);
    if (owned.length !== 1) return false;
    const k = result.card;
    await sequelize.query(
      `INSERT INTO connect_cards (contact_id, token, greeting, met_at, opportunities, more_ways, recipient, research, content_hash, followup_subject, followup_body, revision, expires_at)
       VALUES (:id, :token, :greeting, :met_at, CAST(:opportunities AS JSONB), CAST(:more_ways AS JSONB), CAST(:recipient AS JSONB), CAST(:research AS JSONB), :hash, :subject, :body, :revision, :expires_at)
       ON CONFLICT (contact_id) DO UPDATE SET token = EXCLUDED.token, greeting = EXCLUDED.greeting, met_at = EXCLUDED.met_at,
         opportunities = EXCLUDED.opportunities, more_ways = EXCLUDED.more_ways, recipient = EXCLUDED.recipient, research = EXCLUDED.research,
         content_hash = EXCLUDED.content_hash, followup_subject = EXCLUDED.followup_subject, followup_body = EXCLUDED.followup_body,
         revision = EXCLUDED.revision, expires_at = EXCLUDED.expires_at, updated_at = NOW()`,
      { replacements: { id, token: k.token, greeting: k.greeting, met_at: k.met_at, opportunities: json(k.opportunities), more_ways: json(k.more_ways),
        recipient: json(k.recipient), research: json(k.research), hash: k.content_hash, subject: k.subject, body: k.body, revision: k.revision, expires_at: k.expires_at }, transaction });
    return true;
  }),

  fail: async (id, attempt, errorClass, max) => {
    const r = await select(
      `UPDATE connect_contacts SET prepare_claimed_at = NULL, prepare_error = :ec,
         status = CASE WHEN prepare_attempts >= :max THEN 'prepare_failed' ELSE status END, updated_at = NOW()
       WHERE id = :id AND status = 'preparing' AND prepare_attempts = :attempt RETURNING status`, { id, attempt, ec: errorClass.slice(0, 64), max });
    if (r.length === 0) return 'lost';
    return r[0].status === 'prepare_failed' ? 'failed' : 'retry';
  },
};
