/**
 * Every intern request, for the top of the approver's Work page (CC-20261201-4x3a).
 *
 * Ali, 2026-12-01: "I should be able to see all requests there from all interns at the top of the work page." The queue
 * only lists requests still waiting on a decision, so a request vanished from the board the moment Ali decided it, even
 * when it still needed something (a build ticket, the intern's answer to a send-back). He chose: everything still in
 * motion, plus anything that changed in the last 30 days.
 *
 * Stage is DERIVED from rows the platform already keeps (status + the latest tool decision), never stored:
 *   you     submitted, nobody has sent it back          -> Ali or Kes owe a decision
 *   intern  submitted, and either the last decision was send_back, or the team (Ali, Kes) wrote last on its thread
 *           -> the requester owes an answer. The second half is how a CHANGE request is sent back (Ali, 2026-12-01, option
 *              A: the same verbs on both kinds): a change request has no send_back verb, so Send back on the board is a reply
 *              from Brief, and the stage follows the thread. A requester's reply hands it back to the approver.
 *           2026-12-02 (Update & resubmit): a tool request sent back returns to `you` once the requester writes after the
 *           latest decision (their resubmit posts that message), unless the team wrote after them again.
 *   build   approved to build                           -> the build ticket / build is next
 *   closed  declined, denied, withdrawn, or approved by pointing at an existing tool
 *
 * Read only. A failure is the caller's to log; the queue is served without this list (see boardQueue.loadQueue).
 */
import { QueryTypes } from 'sequelize';

export type RequestStage = 'you' | 'intern' | 'build' | 'closed';

export interface AllRequestRow {
  id: string;
  kind: string;
  title: string;
  domain_key: string;
  status: string;
  requested_by_identity: string;
  requested_at: Date | string | null;
  updated_at: Date | string | null;
  last_verb: string | null;
  /** True when the latest message on the thread is from someone other than the requester. */
  team_wrote_last?: boolean | null;
  /** True when the requester wrote after the latest tool decision (an answer or a resubmit after a send-back). */
  requester_after_decision?: boolean | null;
}

export interface AllRequest {
  kind: 'tool' | 'change';
  id: string;
  title: string;
  from: string;
  context: string;
  status: string;
  stage: RequestStage;
  requestedAt: string | null;
  changedAt: string | null;
}

/** How far back a closed or decided request is still shown. Anything still waiting on someone is shown whatever its age. */
export const RECENT_DAYS = 30;
/** A cap so the Work page never becomes a page of hundreds. */
export const ALL_LIMIT = 200;

/**
 * Pure: the stage from a request's status, its latest tool decision verb, who wrote last on its thread, and whether the
 * requester wrote after the latest decision. Order on a submitted request: the team wrote last -> intern; sent back and
 * not yet answered -> intern; otherwise (never sent back, or answered / resubmitted since) -> you.
 */
export function stageOf(status: string, lastVerb: string | null, teamWroteLast = false, requesterAfterDecision = false): RequestStage {
  if (status === 'submitted') {
    if (teamWroteLast) return 'intern';
    return lastVerb === 'send_back' && !requesterAfterDecision ? 'intern' : 'you';
  }
  if (status === 'approved') return lastVerb === 'assign_existing_tool' ? 'closed' : 'build';
  return 'closed';
}

const iso = (v: Date | string | null): string | null => (v ? new Date(v).toISOString() : null);

/** Pure: a database row in the board's shape. */
export function toAllRequest(r: AllRequestRow): AllRequest {
  return {
    kind: r.kind === 'tool' ? 'tool' : 'change', id: String(r.id), title: r.title, from: r.requested_by_identity,
    context: `agent domain ${r.domain_key}`, status: r.status, stage: stageOf(r.status, r.last_verb, !!r.team_wrote_last, !!r.requester_after_decision),
    requestedAt: iso(r.requested_at), changedAt: iso(r.updated_at),
  };
}

/**
 * The derived-stage columns for a request aliased `r` (last_verb, team_wrote_last, requester_after_decision), shared by
 * loadAllRequests and the resubmit gate (requestResubmit.ts) so both read the stage by one rule.
 */
export const STAGE_COLUMNS = `(SELECT d.verb FROM agent_domain_tool_request_decisions d
              WHERE d.change_request_id = r.id ORDER BY d.decided_at DESC LIMIT 1) AS last_verb,
            (SELECT lower(m.author_identity) <> lower(r.requested_by_identity) FROM agent_domain_tool_request_messages m
              WHERE m.change_request_id = r.id ORDER BY m.posted_at DESC LIMIT 1) AS team_wrote_last,
            EXISTS (SELECT 1 FROM agent_domain_tool_request_messages m
              WHERE m.change_request_id = r.id AND lower(m.author_identity) = lower(r.requested_by_identity)
                AND m.posted_at > (SELECT max(d.decided_at) FROM agent_domain_tool_request_decisions d
                                    WHERE d.change_request_id = r.id)) AS requester_after_decision`;

/** Every request still waiting on someone, plus every request changed in the last RECENT_DAYS, newest change first. */
export async function loadAllRequests(): Promise<AllRequest[]> {
  const { sequelize } = await import('../../config/database');
  const rows = await sequelize.query<AllRequestRow>(
    `SELECT r.id, r.kind, r.title, r.domain_key, r.status, r.requested_by_identity, r.requested_at, r.updated_at,
            ${STAGE_COLUMNS}
       FROM agent_domain_change_requests r
      WHERE r.status = 'submitted'
         OR r.updated_at > now() - make_interval(days => :days)
      ORDER BY r.updated_at DESC NULLS LAST
      LIMIT :limit`,
    { replacements: { days: RECENT_DAYS, limit: ALL_LIMIT }, type: QueryTypes.SELECT },
  );
  return rows.map(toAllRequest);
}
