/**
 * Where a request stands and whose turn it is (TB1.2 my-requests + TB1.5 View request, CC-20261130-u0st).
 *
 * Everything is DERIVED from rows the platform already keeps (the change request, its tool decisions, its messages,
 * its build events; a gov need's presence in the open list), so the board can never disagree with Enterprise. The
 * sentence for a tool request is the platform's own describeWhereItStands; a change request (no tool decisions table)
 * gets the equivalent sentence from its status.
 *
 * Whose turn ("ball in court"), the question View request answers first:
 *   submitted, nobody decided          -> approver (Ali or Kes)
 *   sent back for a missing field      -> requester
 *   approved, build not handed over    -> platform (Ali's team builds it)
 *   approved and handed over / declined / withdrawn / assigned an existing tool -> nobody (closed)
 */
export type Turn = 'approver' | 'requester' | 'platform' | 'nobody';

export interface DecisionLike { verb: string; reason: string | null; missing_field: string | null; assigned_tool_name: string | null; decided_at: string }
export interface BuildEventLike { event: string; occurred_at: string; note: string | null }

/** Pure: the turn for an agent-domain request. */
export function turnFor(status: string, decisions: DecisionLike[], buildEvents: BuildEventLike[] = []): Turn {
  const last = decisions.length ? decisions[decisions.length - 1] : null;
  if (status === 'submitted') return last?.verb === 'send_back' ? 'requester' : 'approver';
  if (status === 'approved') {
    if (last?.verb === 'assign_existing_tool') return 'nobody';
    const handed = buildEvents.some((e) => /hand(ed)?_?over|delivered/i.test(e.event));
    return handed ? 'nobody' : 'platform';
  }
  return 'nobody';
}

/** Pure: the sentence for a CHANGE request (tool requests use the platform's describeWhereItStands). */
export function changeSentence(status: string, declinedReason: string | null): string {
  if (status === 'approved') return 'Approved. The change is Ali\'s team\'s to make.';
  if (status === 'declined') return declinedReason ? `Declined: ${declinedReason}` : 'Declined.';
  if (status === 'withdrawn') return 'Withdrawn by the requester.';
  return 'Waiting for a decision. Nobody has responded yet.';
}

export interface AgentTrack {
  kind: 'tool' | 'change';
  id: string;
  title: string;
  domainKey: string;
  status: string;
  requestedAt: string | null;
  whereItStands: string;
  turn: Turn;
  decisions: DecisionLike[];
  messages: Array<{ author: string; body: string; at: string }>;
  buildEvents: BuildEventLike[];
}

interface RowLike { id: string; kind: string; title: string; domain_key: string; status: string; requested_at: string | null; declined_reason: string | null }

/** Loads the timeline for one agent-domain request row (already scope-checked by the caller). */
export async function trackAgentRequest(row: RowLike, opts: { withMessages: boolean }): Promise<AgentTrack> {
  const isTool = row.kind === 'tool';
  const { loadDecisions } = await import('../agentDomain/toolRequestDecisionService');
  const { describeWhereItStands, listMessages } = await import('../agentDomain/toolRequestConversationService');
  const recorded = isTool ? await loadDecisions(row.id) : [];
  let views: Awaited<ReturnType<typeof import('../agentDomain/toolRequestBuildProgressService').listBuildEvents>> = [];
  if (isTool && row.status === 'approved') {
    const { listBuildEvents } = await import('../agentDomain/toolRequestBuildProgressService');
    views = await listBuildEvents(row.id);
  }
  const decisions: DecisionLike[] = recorded.map((d) => ({ verb: d.verb, reason: d.reason, missing_field: d.missing_field, assigned_tool_name: d.assigned_tool_name, decided_at: d.decided_at }));
  const buildEvents: BuildEventLike[] = views.map((e) => ({ event: String(e.event), occurred_at: e.occurred_at, note: e.note }));
  const whereItStands = isTool ? describeWhereItStands(row.status, recorded, views) : changeSentence(row.status, row.declined_reason);
  const messages = opts.withMessages
    ? (await listMessages(row.id)).map((m) => ({ author: m.author_identity, body: m.body, at: m.posted_at }))
    : [];
  return {
    kind: isTool ? 'tool' : 'change', id: row.id, title: row.title, domainKey: row.domain_key, status: row.status,
    requestedAt: row.requested_at, whereItStands, turn: turnFor(row.status, decisions, buildEvents), decisions, messages, buildEvents,
  };
}
