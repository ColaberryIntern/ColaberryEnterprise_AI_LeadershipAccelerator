import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { StoredReview } from './reviewCard';

/**
 * SC6.3 persistence for the review screen (raw SQL: connect_cards has no write path through the model yet).
 * Every write is conditional on the revision Ali was looking at, so two screens (or a double tap) never overwrite each
 * other and a repeated write is a no-op. Writes apply only while the contact is ready and the card unsent.
 */
export interface ReviewStore {
  load: (id: string) => Promise<StoredReview | null>;
  /** Stores an edited draft at `next.revision`; false when the card moved on, was sent, or the contact is not ready. */
  saveDraft: (id: string, seenRevision: number, next: { subject: string; body: string; revision: number; content_hash: string }) => Promise<boolean>;
  /** Records the approval of `revision`; false when the card moved on, was sent, or the contact is not ready. */
  approve: (id: string, revision: number, approvedBy: string | null) => Promise<boolean>;
}

type Row = Record<string, unknown>;
const select = async (sql: string, replacements: Row): Promise<Row[]> =>
  (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WRITABLE = `contact_id = :id AND revision = :seen AND sent_at IS NULL
  AND EXISTS (SELECT 1 FROM connect_contacts c WHERE c.id = :id AND c.status = 'ready')`;

export const sequelizeReviewStore: ReviewStore = {
  load: async (id) => {
    const r = await select(
      `SELECT c.id, c.name, c.company, c.email, c.status, c.fit,
              k.token, k.expires_at, k.revision, k.approved_revision, k.content_hash, k.recipient, k.research, k.followup_subject, k.followup_body, k.sent_at
       FROM connect_contacts c LEFT JOIN connect_cards k ON k.contact_id = c.id WHERE c.id = :id`, { id });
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
      } : null,
    };
  },

  saveDraft: async (id, seen, next) => (await select(
    `UPDATE connect_cards SET followup_subject = :subject, followup_body = :body, revision = :revision, content_hash = :hash, updated_at = NOW()
     WHERE ${WRITABLE} RETURNING id`,
    { id, seen, subject: next.subject, body: next.body, revision: next.revision, hash: next.content_hash })).length === 1,

  approve: async (id, revision, approvedBy) => (await select(
    `UPDATE connect_cards SET approved_revision = :seen, approved_by = :by,
       approved_at = CASE WHEN approved_revision = :seen THEN approved_at ELSE NOW() END, updated_at = NOW()
     WHERE ${WRITABLE} RETURNING id`,
    { id, seen: revision, by: approvedBy && UUID.test(approvedBy) ? approvedBy : null })).length === 1,
};
