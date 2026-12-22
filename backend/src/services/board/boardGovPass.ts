/**
 * boardGovPass: "Not bidding" on a live gov contract from the Tab Board (CC-20261203-462d, Ali 2026-12-03: "I did not see a
 * place to cancel the build. Will you create a cancel pathway so I can do it within this claude code session", and on what a
 * cancel does: "Also stand the intern down").
 *
 * A contract can be approved and handed to an intern before Ali or Kes decides to bid (boardGovDecision.ts), so a cancel has to
 * undo what the hand-over set in motion, not only the decision. One call:
 *   1. records decision 'no_bid' on the qualification (the same recordDecision the workspace uses). The pipeline stage becomes
 *      'passed', so the contract leaves the board, the queue and its 15-minute Basecamp poster;
 *   2. clears any "We're bidding" mark (board_gov_decisions);
 *   3. stands the intern(s) down by revoking their ACTIVE builder membership on the delivery project. Every intern surface keys on
 *      "has an active intern", not on the stage: the 14:00 nudge cadence (portfolioReport/collect.ts), the morning Gov pursuit
 *      email and the intern portal. Only interns on the live roster are revoked (the same set govPipeline shows as assigned); the
 *      approver's reviewer membership and any staff member's builder membership are untouched. The admin nav also lists a
 *      contract a staff member builds (staffBuilders), and it drops a cancelled one through step 1: govPipeline lists no staff
 *      builders on a no_bid pursuit;
 *   4. posts ONE note on the contract's Basecamp to-do (idempotent through board_ticket_events) and completes it. The turn watcher
 *      reads only Basecamp, so a completed to-do is what stops "your turn" mail.
 *      BC_CLOSE_RULE_OVERRIDE: like a declined intern request (internRequestTickets.completeTodo), a cancelled contract has no work
 *      product, so the two-PDF close rule does not apply.
 *
 * Idempotent: a second call finds the decision already no_bid (no new version), no active interns, the note already claimed, and
 * the to-do already complete (Basecamp answers 204 again).
 * Failure: step 1 is the decision and must succeed (it throws to the route, which answers 500, nothing else is attempted). Steps
 * 2-4 run after it; each failure is logged and named in `notDone`, and calling again retries only what is left. A failed note
 * post releases its claim so the retry posts it.
 * Not handled: re-bidding. That is a new approval in the workspace, and the revoked membership must then be re-granted by hand,
 * because ensureAssigneeCanBuild deliberately never reinstates a revoked member.
 */
import type { StoredTicket } from './ticketStore';

export interface QualHead { canonicalOpportunityId: string; biddingEntity: string; version: number; decision: string }

export interface PassDeps {
  /** The current (head) qualification whose delivery project is this one, or null. */
  head(projectId: string): Promise<QualHead | null>;
  /** The platform identity id for the deciding person's email, or null. */
  identityFor(email: string): Promise<string | null>;
  recordNoBid(h: QualHead, rationale: string, reviewerIdentityId: string): Promise<void>;
  clearBidMark(projectId: string, by: string): Promise<void>;
  /** Revokes the ACTIVE builder memberships of live-roster interns on the project. Returns how many were revoked. */
  standDownInterns(projectId: string): Promise<number>;
  ticket(projectId: string): Promise<StoredTicket | null>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  postComment(todoId: string, html: string): Promise<unknown>;
  completeTodo(todoId: string): Promise<void>;
}

export type PassOutcome =
  | { kind: 'not_found' }
  | { kind: 'no_identity' }
  | { kind: 'passed'; already: boolean; internsStoodDown: number; ticket: 'completed' | 'none' | 'failed'; notDone: string[] };

export const NOTE_KEY = 'gov:not_bidding';
const REASON_MAX = 1000;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Pure. The one note the interns, the gov lead and Ali read on the contract's to-do. Never pricing: only the stated reason. */
export function notBiddingNoteHtml(reason: string): string {
  return '<p><strong>We are not bidding on this one.</strong> No further work is needed on it, and this to-do is now closed. '
    + 'Thank you for the work so far.</p>'
    + `<p>Reason: ${esc(reason.trim().slice(0, REASON_MAX))}</p>`;
}

function log(level: 'info' | 'warn', event: string, projectId: string, extra: Record<string, unknown> = {}, err?: unknown) {
  const line = { timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: level === 'info' ? 'success' : 'partial',
    ...(err ? { error_class: (err as Error)?.name ?? 'UnknownError' } : {}), context: { projectId, ...extra } };
  (level === 'info' ? console.log : console.warn)(JSON.stringify(line));
}

/** Cancel one contract: no-bid, stand the interns down, close its to-do. `by` is the approver's email. */
export async function passGovContract(projectId: string, by: string, reason: string, deps: PassDeps = realDeps): Promise<PassOutcome> {
  const h = await deps.head(projectId);
  if (!h) return { kind: 'not_found' };
  const why = reason.trim().slice(0, REASON_MAX);
  const already = h.decision === 'no_bid';
  if (!already) {
    const who = await deps.identityFor(by);
    if (!who) return { kind: 'no_identity' };
    await deps.recordNoBid(h, `Not bidding (Tab Board, ${by}): ${why}`, who); // must succeed: throws to the route
  }
  const notDone: string[] = [];
  const step = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch (err) { notDone.push(label); log('warn', 'board_gov_pass_step_failed', projectId, { step: label }, err); return fallback; }
  };
  await step('clear the "We\'re bidding" mark', () => deps.clearBidMark(projectId, by), undefined);
  const internsStoodDown = await step('stand the intern down', () => deps.standDownInterns(projectId), 0);
  let ticket: 'completed' | 'none' | 'failed' = 'none';
  const t = await step('find the Basecamp to-do', () => deps.ticket(projectId), null);
  if (t) {
    let ok = true;
    if (await step('post the note on the Basecamp to-do', () => deps.claim(t.id, NOTE_KEY), false)) {
      try { await deps.postComment(t.todoId, notBiddingNoteHtml(why)); } catch (err) {
        ok = false; notDone.push('post the note on the Basecamp to-do');
        log('warn', 'board_gov_pass_step_failed', projectId, { step: 'note' }, err);
        await deps.release(t.id, NOTE_KEY).catch((e) => log('warn', 'board_gov_pass_release_failed', projectId, {}, e));
      }
    }
    // Complete only after the note is there, so nobody sees a closed to-do with no reason on it.
    if (ok) ok = await step('complete the Basecamp to-do', async () => { await deps.completeTodo(t.todoId); return true; }, false);
    ticket = ok ? 'completed' : 'failed';
  }
  log('info', 'board_gov_passed', projectId, { already, internsStoodDown, ticket, notDone: notDone.length });
  return { kind: 'passed', already, internsStoodDown, ticket, notDone };
}

const realDeps: PassDeps = {
  head: async (projectId) => {
    const { default: GovQualification } = await import('../../models/GovQualification');
    const r: any = await GovQualification.findOne({
      where: { delivery_project_id: projectId, status: 'active', superseded_by_id: null }, order: [['version', 'DESC']] });
    return r ? { canonicalOpportunityId: String(r.canonical_opportunity_id), biddingEntity: String(r.bidding_entity), version: Number(r.version), decision: String(r.decision) } : null;
  },
  identityFor: async (email) => {
    const { normalizeEmail } = await import('../../modules/identity/platformIdentityService');
    const normalized = normalizeEmail(email);
    if (!normalized) return null;
    const { default: PlatformIdentity } = await import('../../models/PlatformIdentity');
    const i: any = await PlatformIdentity.findOne({ where: { primary_email: normalized } });
    return i && i.id ? String(i.id) : null;
  },
  recordNoBid: async (h, rationale, reviewerIdentityId) => {
    const { recordDecision } = await import('../factory/govQualification');
    await recordDecision({ canonicalOpportunityId: h.canonicalOpportunityId, biddingEntity: h.biddingEntity, expectedVersion: h.version,
      decision: 'no_bid', rationale, reviewerIdentityId });
  },
  clearBidMark: async (projectId, by) => { await (await import('./boardGovDecision')).setGovDecision(projectId, 'deciding', by); },
  standDownInterns: async (projectId) => {
    const { listAssignableBuilders, listActiveInternsForAssignment } = await import('../factory/govBuildAssignment');
    const roster = new Set((await listActiveInternsForAssignment()).map((a) => a.identityId));
    const ids = (await listAssignableBuilders(projectId)).map((b) => b.identityId).filter((id) => roster.has(id));
    if (!ids.length) return 0;
    const { default: DeliveryProjectMember } = await import('../../models/DeliveryProjectMember');
    const [n] = await DeliveryProjectMember.update({ status: 'revoked', revoked_at: new Date() } as any,
      { where: { delivery_project_id: projectId, platform_identity_id: ids, status: 'active' } });
    return n;
  },
  ticket: async (projectId) => (await import('./ticketStore')).getTicket('gov', projectId),
  claim: async (ticketId, key) => (await import('./ticketStore')).claimEvent(ticketId, key),
  release: async (ticketId, key) => (await import('./ticketStore')).releaseEvent(ticketId, key),
  postComment: async (todoId, html) => (await import('../ops/internRequestTickets')).postComment(todoId, html),
  completeTodo: async (todoId) => (await import('../ops/internRequestTickets')).completeTodo(todoId),
};
