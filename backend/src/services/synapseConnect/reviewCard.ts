import { OFFERING_LABEL, planCard, type CardState, type RecipientCard } from './personalizedCard';
import { checkDraft } from './followUpDrafter';
import type { Statement } from './contactResearch';
import type { Fit, Offering, Rating } from './offeringFit';

/**
 * SC6.3: what Ali reviews before anything reaches a contact, and what an edit or an approval does. Pure: no I/O.
 *
 * - The review shows the research statements with their labels (They told you, From the card, From their website with
 *   the page read, Assumption), the fit as a rating word per offering, the frozen recipient card (the exact payload the
 *   contact's page renders, so Preview is exact by construction), and the follow-up draft with checkDraft's problems.
 * - An edit is checked against the revision Ali was looking at (a stale screen cannot overwrite a newer draft). The same
 *   text again changes nothing; changed text bumps the revision (contentHash covers card and draft), which is what clears
 *   an approval: SC6.4 sends only when approved_revision equals revision. An expired card cannot be edited (its link is dead).
 * - Approve records approved_revision for the revision on screen, only while the draft has no problems. Sending is SC6.4
 *   (followUpSender.ts); while a send holds the card, neither an edit nor an approval can change it.
 */

export interface StoredCard {
  token: string; expires_at: Date; revision: number; approved_revision: number | null; content_hash: string;
  recipient: RecipientCard; statements: Statement[]; website: string | null; research_reason: string | null;
  subject: string; body: string; sent_at: Date | null;
  /** SC6.4: set while a send is in flight (a second tap finds it and sends nothing); send_error is the last failed send's class. */
  send_claim: string | null; send_error: string | null;
  /** True when send_claim is older than SEND_STALE_MINUTES: a send was interrupted (crash, restart) and Try sending again takes it over. */
  send_claim_stale: boolean;
}
export interface StoredReview {
  id: string; name: string | null; company: string | null; email: string | null; status: string; fit: Fit | null; card: StoredCard | null;
}
export interface FitRow { offering: Offering; label: string; rating: Rating; why: string }
export interface ReviewView {
  contact: { id: string; name: string | null; first_name: string | null; company: string | null; email: string | null; status: string };
  statements: Statement[]; website: string | null; research_reason: string | null; fit: FitRow[]; includes: string[];
  card: RecipientCard; draft: { subject: string; body: string }; link: string;
  revision: number; approved: boolean; expires_at: string; expired: boolean; problems: string[];
  sent_at: string | null; sending: boolean; send_error: string | null;
}

/** A send claim older than this was left by an interrupted send; the next Approve and send takes it over (the email ledger still stops a second email). */
export const SEND_STALE_MINUTES = 10;
/** send_error shown for an interrupted send. */
export const INTERRUPTED = 'Interrupted';
const liveClaim = (c: StoredCard): boolean => c.send_claim != null && !c.send_claim_stale;

export const RATING_ORDER: Record<Rating, number> = { high: 0, possible: 1, low: 2 };
export const cardLink = (baseUrl: string, token: string): string => `${baseUrl.replace(/\/+$/, '')}/ali/p/${token}`;

/** What the card holds, said only when the card actually holds it (the kit's six checks named things the card does not carry). */
export function cardIncludes(card: RecipientCard): string[] {
  const out: string[] = [];
  if (card.greeting) out.push('A personal greeting');
  if (card.metAt) out.push('Where you met');
  const n = card.opportunities.length;
  if (n) out.push(`${n === 3 ? 'Three' : n === 2 ? 'Two' : 'One'} AI ${n === 1 ? 'opportunity' : 'opportunities'} in ${card.industryName ? card.industryName.toLowerCase() : 'their industry'}`);
  if (card.opportunities.some((o) => o.tag === 'We talked about this')) out.push('What you talked about, marked');
  if (card.moreWays.length) out.push('More ways to work together');
  return out;
}

export function fitRows(fit: Fit | null): FitRow[] {
  return (fit?.ratings ?? [])
    .map((r) => ({ offering: r.offering, label: OFFERING_LABEL[r.offering], rating: r.rating, why: r.why }))
    .sort((a, b) => RATING_ORDER[a.rating] - RATING_ORDER[b.rating]);
}

export function reviewView(r: StoredReview & { card: StoredCard }, baseUrl: string, now: Date): ReviewView {
  const c = r.card;
  const link = cardLink(baseUrl, c.token);
  const draft = { subject: c.subject, body: c.body };
  return {
    contact: { id: r.id, name: r.name, first_name: c.recipient.firstName, company: r.company, email: r.email, status: r.status },
    statements: c.statements, website: c.website, research_reason: c.research_reason, fit: fitRows(r.fit), includes: cardIncludes(c.recipient),
    card: c.recipient, draft, link, revision: c.revision, approved: c.approved_revision === c.revision,
    expires_at: c.expires_at.toISOString(), expired: c.expires_at.getTime() <= now.getTime(), problems: checkDraft(draft, { card: c.recipient, link }),
    sent_at: c.sent_at ? c.sent_at.toISOString() : null, sending: liveClaim(c) && !c.sent_at,
    send_error: c.sent_at ? null : c.send_claim != null && c.send_claim_stale ? INTERRUPTED : c.send_error,
  };
}

export type EditPlan =
  | { kind: 'stale' } | { kind: 'expired' } | { kind: 'sent' } | { kind: 'sending' } | { kind: 'interrupted' }
  | { kind: 'unchanged' | 'changed'; state: CardState; problems: string[] };

/** Plans an edit of the draft Ali saw at `seenRevision`. The token never changes here (the body carries its link). */
export function planEdit(c: StoredCard, seenRevision: number, draft: { subject: string; body: string }, baseUrl: string, now: Date): EditPlan {
  if (c.sent_at) return { kind: 'sent' };
  // Any claim blocks an edit, a stale one too: if the interrupted send did go out, an edit plus a new approval would
  // send a second email under a new revision. Try sending again settles it first (the ledger answers already_sent).
  if (c.send_claim) return { kind: c.send_claim_stale ? 'interrupted' : 'sending' };
  if (seenRevision !== c.revision) return { kind: 'stale' };
  if (c.expires_at.getTime() <= now.getTime()) return { kind: 'expired' };
  const prev: CardState = { token: c.token, expiresAt: c.expires_at, revision: c.revision, contentHash: c.content_hash };
  const state = planCard(prev, c.recipient, draft, now, undefined, () => c.token);
  return { kind: state.revision === c.revision ? 'unchanged' : 'changed', state, problems: checkDraft(draft, { card: c.recipient, link: cardLink(baseUrl, c.token) }) };
}

export type ApprovePlan = { kind: 'ok' | 'already' | 'stale' | 'expired' | 'sent' | 'sending' | 'not_ready' } | { kind: 'problems'; problems: string[] };

export function planApprove(r: StoredReview & { card: StoredCard }, seenRevision: number, baseUrl: string, now: Date): ApprovePlan {
  const c = r.card;
  if (c.sent_at) return { kind: 'sent' };
  // A live claim is a send in progress. A stale one only exists on the approved revision (edits wait while claimed), so
  // it falls through to 'already' and the send takes the claim over.
  if (liveClaim(c)) return { kind: 'sending' };
  if (r.status !== 'ready') return { kind: 'not_ready' };
  if (seenRevision !== c.revision) return { kind: 'stale' };
  if (c.expires_at.getTime() <= now.getTime()) return { kind: 'expired' };
  const problems = checkDraft({ subject: c.subject, body: c.body }, { card: c.recipient, link: cardLink(baseUrl, c.token) });
  if (problems.length) return { kind: 'problems', problems };
  return { kind: c.approved_revision === c.revision ? 'already' : 'ok' };
}
