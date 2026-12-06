/**
 * opportunityStatus - the marketplace opportunity status machine (Marketplace Intake MK1.2, CC-20261206-ab28;
 * build spec section 2.1). Pure: no I/O, so every edge is unit tested.
 *
 * Ali's ruling (2026-12-05): the system NEVER submits a proposal. So `submitted`, and every outcome a person learns
 * from the marketplace (interview, won, lost, delivered), plus `opened` (a person clicked Open), can only be set by a
 * PERSON actor. A system actor asking for one of those is refused, as is any edge not in TRANSITIONS.
 *
 * Moving to the status you are already in is a no-op (`same: true`), not an error, so a retried request is safe.
 */

export const OPPORTUNITY_STATUSES = [
  'new', 'scored', 'rejected', 'opened', 'drafting', 'draft_ready', 'submitted',
  'interview', 'won', 'lost', 'expired', 'building', 'delivered',
] as const;
export type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

/** Who is asking: a person (their email) or a system job (its name). */
export type Actor = { kind: 'person'; email: string } | { kind: 'system'; name: string };

/** The allowed edges (spec 2.1). Anything else is IllegalTransition (409 at the route). */
export const TRANSITIONS: Readonly<Record<OpportunityStatus, ReadonlyArray<OpportunityStatus>>> = {
  new: ['scored', 'rejected', 'expired'],
  scored: ['opened', 'rejected', 'expired'],
  // An approver may still open an auto-rejected job (MK2.3 boundary: their judgment beats the filter).
  rejected: ['opened', 'expired'],
  // A person may submit without using the drafter (they wrote it themselves).
  opened: ['drafting', 'submitted', 'lost', 'expired'],
  // A drafter failure returns the opportunity to opened (MK2.4).
  drafting: ['draft_ready', 'opened'],
  draft_ready: ['drafting', 'submitted', 'lost', 'expired'],
  submitted: ['interview', 'won', 'lost', 'expired'],
  interview: ['won', 'lost', 'expired'],
  won: ['building', 'delivered'],
  building: ['delivered'],
  lost: [],
  expired: [],
  delivered: [],
};

/** States only a person may set (the system drafts and scores; it never submits or decides an outcome). */
export const PERSON_ONLY: ReadonlySet<OpportunityStatus> = new Set<OpportunityStatus>([
  'opened', 'submitted', 'interview', 'won', 'lost', 'delivered',
]);

export class IllegalTransitionError extends Error {
  constructor(public from: string, public to: string, reason: string) {
    super(`Cannot move an opportunity from ${from} to ${to}: ${reason}`);
    this.name = 'IllegalTransitionError';
  }
}

export function isStatus(s: unknown): s is OpportunityStatus {
  return typeof s === 'string' && (OPPORTUNITY_STATUSES as readonly string[]).includes(s);
}

/** The actor's identity as stored on the event row. */
export function actorLabel(a: Actor): string {
  return a.kind === 'person' ? a.email : a.name;
}

/**
 * Decide a transition. Returns {same:true} for a no-op (already there); throws IllegalTransitionError for an unknown
 * status, an edge not in TRANSITIONS, a person-only target asked for by a system actor, or a person without an email.
 */
export function checkTransition(from: string, to: string, actor: Actor): { same: boolean } {
  if (!isStatus(from)) throw new IllegalTransitionError(from, to, 'the current status is unknown');
  if (!isStatus(to)) throw new IllegalTransitionError(from, to, 'the requested status is unknown');
  if (actor.kind === 'person' && !/^[^\s@]+@[^\s@]+$/.test(actor.email ?? '')) {
    throw new IllegalTransitionError(from, to, 'a person actor needs an email');
  }
  if (from === to) return { same: true };
  if (!TRANSITIONS[from].includes(to)) throw new IllegalTransitionError(from, to, 'that move is not allowed');
  if (PERSON_ONLY.has(to) && actor.kind !== 'person') {
    throw new IllegalTransitionError(from, to, `only a person can set ${to} (the system never submits or decides an outcome)`);
  }
  return { same: false };
}
