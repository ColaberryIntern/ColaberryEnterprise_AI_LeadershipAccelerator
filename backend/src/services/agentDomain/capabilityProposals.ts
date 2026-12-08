/**
 * Capability proposals: the approval chain (AB1.2, CC-20261205-sch1; SYNAPSE_AGENT_BUILDER_FLOW.html, Ali 2026-12-08).
 *
 *   Path A, the intern:   draft -> (send) with_manager -> (manager approves) with_ali -> (Ali approves) approved
 *   Path B, the manager:  a manager's own request starts at with_ali ("counts as manager-approved")
 *   Either step:          send back (a note is required) -> sent_back -> the intern edits and sends again
 *                         decline (a reason is required) -> declined, which is final
 * A domain no role covers (website) skips the manager step. Ali may act at the manager step too, as himself. View as is
 * READ ONLY (AB1.1, Ali's default A): an actor carrying viewingAs is refused every write (ViewAsIsReadOnly).
 *
 * Pure: who may do what, and what a decision changes. The caller loads the proposal and persists the result; a decision on
 * a proposal that already moved (a double click, two managers at once) changes nothing and says so (idempotent).
 */
export const STATUSES = ['draft', 'with_manager', 'with_ali', 'approved', 'sent_back', 'declined', 'delivered'] as const;
export type ProposalStatus = typeof STATUSES[number];
export const SOURCES = ['research', 'intern', 'manager', 'already_started'] as const;
export type ProposalSource = typeof SOURCES[number];
export const VERDICTS = ['approve', 'send_back', 'decline'] as const;
export type Verdict = typeof VERDICTS[number];

/** Plain words for each status, the same on every tab (both sides always see the same status). */
export const STATUS_LABEL: Readonly<Record<ProposalStatus, string>> = Object.freeze({
  draft: 'Draft', with_manager: 'With manager', with_ali: 'With Ali', approved: 'Approved, ready to build', sent_back: 'Sent back', declined: 'Declined', delivered: 'Delivered',
});

export interface Actor {
  email: string;
  /** Domains this person decides as a manager (roleTabs.managerDomains). */
  managerDomains: readonly string[];
  /** Domains this person builds (BoardIdentity.agentDomains). */
  buildDomains: readonly string[];
  /** The final approver (Ali). */
  finalApprover: boolean;
  /** The role tab Ali is viewing, when he acts from View as. */
  viewingAs?: string | null;
}

export interface ProposalState { id: string; domainKey: string; status: ProposalStatus; proposedBy: string }

export interface Transition { next: ProposalStatus; stage: 'send' | 'manager' | 'final' | 'handover' }

export class ProposalRefused extends Error {
  constructor(message: string, readonly status: number, readonly errorClass: string) { super(message); this.name = 'ProposalRefused'; }
}

const refuse = (msg: string, code = 403, cls = 'NotYourDecision'): never => { throw new ProposalRefused(msg, code, cls); };

/** View as only looks. The routes refuse `as` before this; this keeps the rule true for any other caller too. */
export function refuseViewingAs(actor: Actor): void {
  if (actor.viewingAs) refuse('View as is read only. Switch back to your own tab to act.', 403, 'ViewAsIsReadOnly');
}

/** Where a sent proposal goes first: the manager, unless no role covers the domain. */
export function firstStop(domainKey: string, domainsWithoutRole: readonly string[]): ProposalStatus {
  return domainsWithoutRole.includes(domainKey) ? 'with_ali' : 'with_manager';
}

/** Who may see a proposal: its builder, a manager of its domain, the final approver. */
export function canSee(actor: Actor, p: Pick<ProposalState, 'domainKey'>): boolean {
  return actor.finalApprover || actor.managerDomains.includes(p.domainKey) || actor.buildDomains.includes(p.domainKey);
}

/** The intern sends (or re-sends) their proposal. Only from draft or sent_back, only by someone who builds the domain. */
export function sendTransition(actor: Actor, p: ProposalState, domainsWithoutRole: readonly string[]): Transition | null {
  refuseViewingAs(actor);
  if (!actor.buildDomains.includes(p.domainKey) && !actor.finalApprover) refuse('Only the intern building this domain sends its proposals.');
  if (p.status !== 'draft' && p.status !== 'sent_back') return null; // already on its way: nothing changes
  return { next: firstStop(p.domainKey, domainsWithoutRole), stage: 'send' };
}

/**
 * A decision. Returns null when the proposal is no longer at a step this actor decides (it already moved): the caller
 * answers with the current state and records nothing. A send back or decline needs words.
 */
export function decideTransition(actor: Actor, p: ProposalState, verdict: Verdict, note: string): Transition | null {
  refuseViewingAs(actor);
  if (!(VERDICTS as readonly string[]).includes(verdict)) refuse('That is not a decision.', 400, 'ValidationError');
  if ((verdict === 'send_back' || verdict === 'decline') && note.trim().length < 3) refuse('Say why, so they know what to change.', 400, 'ValidationError');
  if (p.status === 'with_manager') {
    const manager = actor.managerDomains.includes(p.domainKey);
    if (!manager && !actor.finalApprover) refuse('Only a manager for this domain decides it now.');
    if (!actor.finalApprover && p.proposedBy.toLowerCase() === actor.email.toLowerCase()) refuse('Someone else decides what you proposed.');
    return { next: verdict === 'approve' ? 'with_ali' : verdict === 'send_back' ? 'sent_back' : 'declined', stage: 'manager' };
  }
  if (p.status === 'with_ali') {
    if (!actor.finalApprover) {
      if (actor.managerDomains.includes(p.domainKey) || actor.buildDomains.includes(p.domainKey)) return null; // not theirs any more
      refuse('Only Ali gives the final approval.');
    }
    return { next: verdict === 'approve' ? 'approved' : verdict === 'send_back' ? 'sent_back' : 'declined', stage: 'final' };
  }
  if (!canSee(actor, p)) refuse('You cannot decide this one.');
  return null; // draft, sent_back, approved, declined: nobody decides now
}

/** Who may file a request straight to Ali (Path B): a manager of the domain, or Ali. */
export function canRequestAsManager(actor: Actor, domainKey: string): boolean {
  return actor.finalApprover || actor.managerDomains.includes(domainKey);
}

/** A capability key for a proposal with no catalog id: domain + a slug of the title. Stable, so a retry finds the same row. */
export function customKey(domainKey: string, title: string): string {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'capability';
  return `${domainKey}.custom.${slug}`;
}

/**
 * AB4.3: the hand-over (phase 5). Once L4 verifies, a manager of the domain confirms the agent does the job, watched:
 *   confirm  approved -> delivered (the capability counts as finished; the intern may open the next capability tab)
 *   not_yet  stays approved, at L4, with the manager's note (a note is required)
 * A domain no role covers has no manager: Ali confirms it (as himself; View as is read only). Returns null when it was
 * already delivered (a double click): nothing changes.
 */
export const HANDOVER_VERDICTS = ['confirm', 'not_yet'] as const;
export type HandoverVerdict = typeof HANDOVER_VERDICTS[number];
export function handoverTransition(actor: Actor, p: ProposalState, verdict: HandoverVerdict, note: string, l4Verified: boolean): Transition | null {
  refuseViewingAs(actor);
  if (!(HANDOVER_VERDICTS as readonly string[]).includes(verdict)) refuse('Confirm, or Not yet with a note.', 400, 'ValidationError');
  if (!actor.managerDomains.includes(p.domainKey) && !actor.finalApprover) refuse('Only a manager of this domain confirms the hand-over.');
  if (p.status === 'delivered') return null;
  if (p.status !== 'approved') refuse('It is not being built yet.', 409, 'NotBuilding');
  if (!l4Verified) refuse('L4 has not verified yet: the agent has to do the job, watched, first.', 409, 'L4NotVerified');
  if (verdict === 'not_yet') {
    if (note.trim().length < 3) refuse('Say what is still missing, so the intern knows.', 400, 'ValidationError');
    return { next: 'approved', stage: 'handover' };
  }
  return { next: 'delivered', stage: 'handover' };
}

/**
 * AB3.2: Paused (section 6). A manager of the domain or Ali pauses a capability being built, with why, or resumes it. The tab
 * stays; the tracker shows "Paused" and the reason on every tab. Only an approved (building) capability can be paused.
 */
export function pauseAllowed(actor: Actor, p: ProposalState, pause: boolean, note: string): void {
  refuseViewingAs(actor);
  if (!actor.managerDomains.includes(p.domainKey) && !actor.finalApprover) refuse('Only a manager of this domain or Ali pauses a build.');
  if (p.status !== 'approved') refuse('Only a capability being built can be paused.', 409, 'NotBuilding');
  if (pause && note.trim().length < 3) refuse('Say why it is paused.', 400, 'ValidationError');
}
