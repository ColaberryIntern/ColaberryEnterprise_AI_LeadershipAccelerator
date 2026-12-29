import api from '../utils/api';

/**
 * Synapse Connect review client (SC6.3 + SC6.4): read what Prepare made, save an edited draft (also "Save for later"),
 * and approve and send the revision on screen (only approveAndSend sends, and the server sends it once). Shapes mirror
 * backend/src/routes/admin/connectReviewRoutes.ts. Every call is `quiet`: the review screen shows its own messages.
 */
const BASE = '/api/admin/connect/contacts';
const quiet = { quiet: true } as const;

export type Origin = 'told' | 'card' | 'website' | 'assumption';
export type Rating = 'high' | 'possible' | 'low';
export interface Statement { text: string; origin: Origin; label: string; page: string | null }
export interface FitRow { offering: string; label: string; rating: Rating; why: string }
export interface RecipientOpportunity { key: string; title: string; blurb: string; tag: string }
export interface MoreWay { offering: string; label: string; reason: string | null }
/** Exactly what the contact's page renders (frozen when Prepare ran). */
export interface RecipientCard {
  firstName: string | null; greeting: string; intro: string; company: string | null; metAt: string | null; industryName: string | null;
  opportunities: RecipientOpportunity[]; moreWays: MoreWay[]; preparedBy: string;
}
export interface Review {
  contact: { id: string; name: string | null; first_name: string | null; company: string | null; email: string | null; status: string };
  statements: Statement[]; website: string | null; research_reason: string | null; fit: FitRow[]; includes: string[];
  card: RecipientCard; draft: { subject: string; body: string }; link: string;
  revision: number; approved: boolean; expires_at: string; expired: boolean; problems: string[];
  /** SC6.4: when it went out; true while a send holds the card; the last failed send's class (SendStopped, InFlight, ...). */
  sent_at: string | null; sending: boolean; send_error: string | null;
}
export type ReviewOutcome = 'saved' | 'unchanged' | 'approved' | 'already' | 'sent' | 'send_failed';

const path = (id: string) => `${BASE}/${encodeURIComponent(id)}/card`;

export async function getReview(id: string): Promise<{ review: Review }> {
  return (await api.get(path(id), quiet)).data;
}

export async function saveDraft(id: string, revision: number, draft: { subject: string; body: string }): Promise<{ review: Review; outcome: ReviewOutcome }> {
  return (await api.patch(path(id), { revision, subject: draft.subject, body: draft.body }, quiet)).data;
}

export async function approveDraft(id: string, revision: number, email: string | null): Promise<{ review: Review; outcome: ReviewOutcome }> {
  return (await api.post(`${path(id)}/approve`, { revision, email }, quiet)).data;
}

/**
 * Approves the revision on screen, for the To address on screen, and sends it now. outcome send_failed means nothing went
 * out (review.send_error says why). A RecipientChanged refusal means the address was edited after the screen loaded.
 */
export async function approveAndSend(id: string, revision: number, email: string | null): Promise<{ review: Review; outcome: ReviewOutcome }> {
  return (await api.post(`${path(id)}/approve-send`, { revision, email }, quiet)).data;
}

/** The server's error_class on a refused call (Stale, Expired, DraftProblems, ...), or null. */
export function errorClassOf(err: unknown): string | null {
  const d = (err as { response?: { data?: { error_class?: unknown } } })?.response?.data;
  return typeof d?.error_class === 'string' ? d.error_class : null;
}
