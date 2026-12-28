import { buildRecipientCard, planCard } from '../personalizedCard';
import { draftFollowUp } from '../followUpDrafter';
import { offeringFit } from '../offeringFit';
import { ORIGIN_LABEL, type Statement } from '../contactResearch';
import { cardLink, type StoredReview } from '../reviewCard';
import type { ReviewStore } from '../reviewStore';

/**
 * A prepared contact built by the real card and draft code (invented person), and an in-memory ReviewStore with the
 * SQL's write rules (reviewStore.integration.test.ts proves the SQL): writes only at the revision on screen, while the
 * contact is ready and the card unsent.
 */
export const BASE_URL = 'https://enterprise.colaberry.ai';
export const REVIEW_ID = 'c0de0000-0000-4000-8000-000000000001';
export const TOKEN = 'T'.repeat(22); // an invented 22-character card token
export const NOW = new Date('2027-02-18T15:00:00Z');

export function preparedReview(over: { status?: string; expiresAt?: Date } = {}): StoredReview {
  const statements: Statement[] = [
    { text: 'Loses money on change orders', origin: 'told', label: ORIGIN_LABEL.told, page: null },
    { text: 'Owner at Brightline Tile Co', origin: 'card', label: ORIGIN_LABEL.card, page: null },
    { text: 'Installs commercial tile across North Texas', origin: 'website', label: ORIGIN_LABEL.website, page: 'https://brightline.example/about' },
    { text: 'Likely runs estimating in spreadsheets', origin: 'assumption', label: ORIGIN_LABEL.assumption, page: null },
  ];
  const fit = offeringFit({ title: 'Owner', company: 'Brightline Tile Co', interests: ['training'], note: 'Loses money on change orders.' });
  const { card, topics } = buildRecipientCard({ contact: { name: 'Jordan Reyes', company: 'Brightline Tile Co', industry_id: 'construction', interests: ['training'] },
    metAt: 'the Plano Builders Breakfast', statements, fit });
  const draft = draftFollowUp({ card, topics, link: cardLink(BASE_URL, TOKEN) });
  const state = planCard(null, card, draft, NOW, undefined, () => TOKEN);
  return {
    id: REVIEW_ID, name: 'Jordan Reyes', company: 'Brightline Tile Co', email: 'jordan@brightline.example', status: over.status ?? 'ready', fit,
    card: { token: TOKEN, expires_at: over.expiresAt ?? state.expiresAt, revision: state.revision, approved_revision: null, content_hash: state.contentHash,
      recipient: card, statements, website: 'Read 1 page of their website.', research_reason: null, subject: draft.subject, body: draft.body, sent_at: null },
  };
}

export function memoryReviewStore(seed: StoredReview[] = [preparedReview()]) {
  const rows = new Map(seed.map((r) => [r.id, structuredClone(r)]));
  const approvals: Array<{ id: string; revision: number; by: string | null }> = [];
  const writable = (id: string, seen: number) => {
    const r = rows.get(id);
    return r && r.card && r.status === 'ready' && !r.card.sent_at && r.card.revision === seen ? r : null;
  };
  const store: ReviewStore = {
    load: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : null),
    saveDraft: async (id, seen, next) => {
      const r = writable(id, seen);
      if (!r || !r.card) return false;
      Object.assign(r.card, { subject: next.subject, body: next.body, revision: next.revision, content_hash: next.content_hash });
      return true;
    },
    approve: async (id, revision, by) => {
      const r = writable(id, revision);
      if (!r || !r.card) return false;
      r.card.approved_revision = revision; approvals.push({ id, revision, by });
      return true;
    },
  };
  return { store, rows, approvals };
}
