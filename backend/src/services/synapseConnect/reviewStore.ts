import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { SEND_STALE_MINUTES, type StoredReview } from './reviewCard';

/**
 * SC6.3 persistence for the review screen (raw SQL: connect_cards has no write path through the model yet).
 * Every write is conditional on the revision Ali was looking at, so two screens (or a double tap) never overwrite each
 * other and a repeated write is a no-op. Writes apply only while the contact is ready, the card unsent and no send holds it.
 */
export interface ReviewStore {
  load: (id: string) => Promise<StoredReview | null>;
  /** Stores an edited draft at `next.revision`; false when the card moved on, was sent, or the contact is not ready. */
  saveDraft: (id: string, seenRevision: number, next: { subject: string; body: string; revision: number; content_hash: string }) => Promise<boolean>;
  /**
   * Records the approval of `revision` for the address on Ali's screen (`email`); false when the card moved on, was
   * sent, the contact is not ready, or the contact's email is no longer `email` (it was edited after the screen loaded).
   */
  approve: (id: string, revision: number, approvedBy: string | null, email: string | null) => Promise<boolean>;
  /**
   * SC6.4: the atomic send claim. Takes the card for `revision` only when that revision is the approved one, the card is
   * unsent and unexpired, the contact is ready, and no other send holds it (a claim older than `staleMinutes` was left by
   * a crash and is taken over; the email ledger still stops a second email). Exactly one of two racing taps gets true.
   * The contact's email must still be `email`, the address the send is about to use, so an edit that lands between
   * loading the review and claiming it makes the claim fail instead of sending to an address nobody approved.
   */
  claimSend: (id: string, revision: number, claim: string, staleMinutes: number, email: string) => Promise<boolean>;
  /** Marks the card sent and the contact 'sent', in one statement, only while `claim` holds the card. */
  markSent: (id: string, claim: string) => Promise<boolean>;
  /** Lets go of `claim` and records why the send did not go out; the contact stays ready, so a retry is one tap. */
  releaseSend: (id: string, claim: string, errorClass: string) => Promise<boolean>;
}

type Row = Record<string, unknown>;
const select = async (sql: string, replacements: Row, transaction?: Transaction): Promise<Row[]> =>
  (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction })) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WRITABLE = `contact_id = :id AND revision = :seen AND sent_at IS NULL AND send_claim IS NULL
  AND EXISTS (SELECT 1 FROM connect_contacts c WHERE c.id = :id AND c.status = 'ready')`;

export const sequelizeReviewStore: ReviewStore = {
  load: async (id) => {
    const r = await select(
      `SELECT c.id, c.name, c.company, c.email, c.status, c.fit,
              k.token, k.expires_at, k.revision, k.approved_revision, k.content_hash, k.recipient, k.research, k.followup_subject, k.followup_body, k.sent_at, k.send_claim, k.send_error,
              (k.send_claim IS NOT NULL AND k.updated_at < NOW() - make_interval(mins => :stale)) AS send_claim_stale
       FROM connect_contacts c LEFT JOIN connect_cards k ON k.contact_id = c.id WHERE c.id = :id`, { id, stale: SEND_STALE_MINUTES });
    if (r.length === 0) return null;
    const x = r[0];
    const research = (x.research ?? {}) as { statements?: unknown; website?: unknown; reason?: unknown };
    const hasCard = x.token != null && x.recipient != null;
    return {
      id: String(x.id), name: (x.name as string | null) ?? null, company: (x.company as string | null) ?? null, email: (x.email as string | null) ?? null,
      status: String(x.status), fit: (x.fit as StoredReview['fit']) ?? null,
      card: hasCard ? {
        token: String(x.token), expires_at: new Date(x.expires_at as string), revision: Number(x.revision),
        approved_revision: x.approved_revision == null ? null : Number(x.approved_revision), content_hash: String(x.content_hash ?? ''),
        recipient: x.recipient as NonNullable<StoredReview['card']>['recipient'],
        statements: Array.isArray(research.statements) ? research.statements as NonNullable<StoredReview['card']>['statements'] : [],
        website: typeof research.website === 'string' ? research.website : null, research_reason: typeof research.reason === 'string' ? research.reason : null,
        subject: String(x.followup_subject ?? ''), body: String(x.followup_body ?? ''), sent_at: x.sent_at ? new Date(x.sent_at as string) : null,
        send_claim: (x.send_claim as string | null) ?? null, send_error: (x.send_error as string | null) ?? null, send_claim_stale: x.send_claim_stale === true,
      } : null,
    };
  },

  saveDraft: async (id, seen, next) => (await select(
    `UPDATE connect_cards SET followup_subject = :subject, followup_body = :body, revision = :revision, content_hash = :hash, updated_at = NOW()
     WHERE ${WRITABLE} RETURNING id`,
    { id, seen, subject: next.subject, body: next.body, revision: next.revision, hash: next.content_hash })).length === 1,

  // Card row locked first, the same order as an email/name edit (contactStore.update). The email check then runs as a
  // new statement, so it reads an edit that committed while this waited (one UPDATE would recheck the contact against
  // its old snapshot and approve the address the edit just replaced).
  approve: async (id, revision, approvedBy, email) => sequelize.transaction(async (t) => {
    await select(`SELECT contact_id FROM connect_cards WHERE contact_id = :id FOR UPDATE`, { id }, t);
    return (await select(
      `UPDATE connect_cards SET approved_revision = :seen, approved_by = :by,
         approved_at = CASE WHEN approved_revision = :seen THEN approved_at ELSE NOW() END, updated_at = NOW()
       WHERE ${WRITABLE} AND EXISTS (SELECT 1 FROM connect_contacts c WHERE c.id = :id AND c.email IS NOT DISTINCT FROM :email) RETURNING id`,
      { id, seen: revision, by: approvedBy && UUID.test(approvedBy) ? approvedBy : null, email }, t)).length === 1;
  }),

  claimSend: async (id, revision, claim, staleMinutes, email) => (await select(
    `UPDATE connect_cards SET send_claim = :claim, updated_at = NOW()
     WHERE contact_id = :id AND revision = :rev AND approved_revision = :rev AND sent_at IS NULL AND expires_at > NOW()
       AND (send_claim IS NULL OR updated_at < NOW() - make_interval(mins => :stale))
       AND EXISTS (SELECT 1 FROM connect_contacts c WHERE c.id = :id AND c.status = 'ready' AND c.email = :email)
     RETURNING id`,
    { id, rev: revision, claim, stale: staleMinutes, email })).length === 1,

  markSent: async (id, claim) => (await select(
    `WITH k AS (
       UPDATE connect_cards SET sent_at = NOW(), send_claim = NULL, send_error = NULL, updated_at = NOW()
       WHERE contact_id = :id AND send_claim = :claim AND sent_at IS NULL RETURNING contact_id)
     UPDATE connect_contacts c SET status = 'sent', updated_at = NOW() FROM k WHERE c.id = k.contact_id RETURNING c.id`,
    { id, claim })).length === 1,

  releaseSend: async (id, claim, errorClass) => (await select(
    `UPDATE connect_cards SET send_claim = NULL, send_error = :err, updated_at = NOW()
     WHERE contact_id = :id AND send_claim = :claim AND sent_at IS NULL RETURNING id`,
    { id, claim, err: errorClass.slice(0, 64) })).length === 1,
};
