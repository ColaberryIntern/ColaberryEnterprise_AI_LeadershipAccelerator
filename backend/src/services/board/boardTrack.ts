/**
 * Where a request stands and whose turn it is (TB1.2 my-requests + TB1.5 View request, CC-20261130-u0st).
 *
 * Everything is DERIVED from rows the platform already keeps (the change request, its tool decisions, its messages,
 * its build events; a gov need's presence in the open list), so the board can never disagree with Enterprise. The
 * sentence for a tool request is the platform's own describeWhereItStands; a change request (no tool decisions table)
 * gets the equivalent sentence from its status.
 *
 * Whose turn ("ball in court"), the question View request answers first:
 *   submitted, nobody decided          -> approver (Ali or Kes), unless the team wrote last on its thread -> requester
 *   sent back for a missing field      -> requester, until the requester writes after it (an answer or Update & resubmit,
 *                                         2026-12-02) -> approver again; the same rule as stageOf in boardAllRequests
 *   approved, build not handed over    -> platform (Ali's team builds it)
 *   approved and handed over / declined / withdrawn / assigned an existing tool -> nobody (closed)
 */
import type { LastMessage, ToolSummary } from './boardReplies';

export type Turn = 'approver' | 'requester' | 'platform' | 'nobody';

export interface DecisionLike { verb: string; reason: string | null; missing_field: string | null; assigned_tool_name: string | null; decided_at: string }
export interface BuildEventLike { event: string; occurred_at: string; note: string | null }

/**
 * Pure: did the requester answer a decision, i.e. is the LAST message on the thread theirs and newer than the latest
 * decision? The same rule as stageOf in boardAllRequests (the team writing last keeps it with the requester). It reads the
 * `lastMessage` both tracker paths carry (the single tracker computes it, the intern's list batch-loads it).
 */
export function requesterAnsweredLast(decisions: DecisionLike[], lastMessage: LastMessage | null): boolean {
  const last = decisions.length ? decisions[decisions.length - 1] : null;
  if (!last || !lastMessage || lastMessage.by !== 'requester') return false;
  return Date.parse(lastMessage.at) > Date.parse(last.decided_at);
}

/**
 * Pure: the turn for an agent-domain request. On a submitted request it follows the board's stageOf exactly: the team
 * wrote last -> requester (how a change request is sent back); sent back and not answered -> requester; else approver.
 */
export function turnFor(status: string, decisions: DecisionLike[], buildEvents: BuildEventLike[] = [], requesterAnswered = false, teamWroteLast = false): Turn {
  const last = decisions.length ? decisions[decisions.length - 1] : null;
  if (status === 'submitted') {
    if (teamWroteLast) return 'requester';
    return last?.verb === 'send_back' && !requesterAnswered ? 'requester' : 'approver';
  }
  if (status === 'approved') {
    if (last?.verb === 'assign_existing_tool') return 'nobody';
    const handed = buildEvents.some((e) => /hand(ed)?_?over|delivered/i.test(e.event));
    return handed ? 'nobody' : 'platform';
  }
  return 'nobody';
}

const centralDay = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' });

/** Pure: the sentence for a CHANGE request (tool requests use the platform's describeWhereItStands). */
export function changeSentence(status: string, declinedReason: string | null, buildEvents: BuildEventLike[] = []): string {
  const handed = status === 'approved' ? buildEvents.find((e) => e.event === 'handed_over') : undefined;
  if (handed) return `Done. Closed ${centralDay(handed.occurred_at)}${handed.note ? `: ${handed.note}` : '.'}`;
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
  /** What the requester wrote when they filed it (CC-20261201-4x3a). The board could not show the ask itself before. */
  description: string | null;
  /** A tool request's own answers (purpose, what it unblocks, how it is judged). `null` for a change request. */
  toolRequest: ToolSummary | null;
  /** Who wrote last on the thread and when. Drives "New reply" on both boards, and (2026-12-02) the turn on a submitted
   *  request: the team writing last makes it the requester's; the requester answering a send-back makes it the approver's. */
  lastMessage: LastMessage | null;
  /** The request's Basecamp ticket (board_tickets), once one was opened. Null when none, or when the read failed. */
  ticketUrl: string | null;
  /** When someone other than the requester last commented on that ticket. Null when nobody has since it was first read. */
  ticketCommentAt: string | null;
}

/** The stored ticket url and its last comment, read on their own: a failure costs what it was reading and logs, never the tracker. */
async function ticketOrNone(id: string): Promise<{ ticketUrl: string | null; ticketCommentAt: string | null }> {
  let ticketUrl: string | null = null;
  try {
    const { getTicket } = await import('./ticketStore');
    ticketUrl = (await getTicket('request', id))?.url ?? null;
    if (!ticketUrl) return { ticketUrl, ticketCommentAt: null };
    const { lastTicketCommentAt } = await import('./ticketStore');
    return { ticketUrl, ticketCommentAt: await lastTicketCommentAt(id) };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_track_ticket_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    return { ticketUrl, ticketCommentAt: null };
  }
}

interface RowLike { id: string; kind: string; title: string; domain_key: string; status: string; requested_at: string | null; declined_reason: string | null;
  description?: string | null; requested_by_identity?: string }

/** Loads the timeline for one agent-domain request row (already scope-checked by the caller). */
export async function trackAgentRequest(row: RowLike, opts: { withMessages: boolean; lastMessage?: LastMessage | null }): Promise<AgentTrack> {
  const isTool = row.kind === 'tool';
  const { loadDecisions } = await import('../agentDomain/toolRequestDecisionService');
  const { describeWhereItStands, listMessages } = await import('../agentDomain/toolRequestConversationService');
  const recorded = isTool ? await loadDecisions(row.id) : [];
  let views: Awaited<ReturnType<typeof import('../agentDomain/toolRequestBuildProgressService').listBuildEvents>> = [];
  if (row.status === 'approved') { // both kinds: a change request is closed the same way (requestClose.ts)
    const { listBuildEvents } = await import('../agentDomain/toolRequestBuildProgressService');
    views = await listBuildEvents(row.id);
  }
  const decisions: DecisionLike[] = recorded.map((d) => ({ verb: d.verb, reason: d.reason, missing_field: d.missing_field, assigned_tool_name: d.assigned_tool_name, decided_at: d.decided_at }));
  const buildEvents: BuildEventLike[] = views.map((e) => ({ event: String(e.event), occurred_at: e.occurred_at, note: e.note }));
  const whereItStands = isTool ? describeWhereItStands(row.status, recorded, views) : changeSentence(row.status, row.declined_reason, buildEvents);
  const messages = opts.withMessages
    ? (await listMessages(row.id)).map((m) => ({ author: m.author_identity, body: m.body, at: m.posted_at }))
    : [];
  const { loadToolSummary, lastMessageOf } = await import('./boardReplies');
  const toolRequest = isTool ? await loadToolSummary(row.id) : null;
  // With the thread in hand the signal is computed from it; a list read passes the batch-loaded value instead.
  const lastMessage = opts.withMessages ? lastMessageOf(messages, row.requested_by_identity ?? '') : (opts.lastMessage ?? null);
  return {
    kind: isTool ? 'tool' : 'change', id: row.id, title: row.title, domainKey: row.domain_key, status: row.status,
    requestedAt: row.requested_at, whereItStands, turn: turnFor(row.status, decisions, buildEvents, requesterAnsweredLast(decisions, lastMessage), lastMessage?.by === 'team'), decisions, messages, buildEvents,
    description: row.description ?? null, toolRequest, lastMessage, ...(await ticketOrNone(row.id)),
  };
}
