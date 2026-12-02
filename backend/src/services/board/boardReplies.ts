/**
 * Two-way replies on a board request (CC-20261201-4x3a).
 *
 * The message thread already exists (agent_domain_tool_request_messages, posted through
 * POST /api/board/builder/requests/:id/messages by the requester or an approver). What was missing is the
 * SIGNAL: `turnFor` reads decisions only, so a reply from either side changed nothing anybody could see.
 * Ali declined a request with a list for the builder to pick from, and her answer would have landed in a
 * thread no screen pointed at.
 *
 * This module adds the signal (2026-12-02: the tracker's turn and the board's stage now also read it, by one rule; see
 * boardAllRequests.stageOf and boardTrack.turnFor):
 *   - `lastMessage` on a request: who wrote last, the requester or the team (Ali, Kes), and when.
 *   - `loadRepliesWaiting`: DECIDED requests whose last word is the requester's, so a reply after a decline or
 *     an approval reaches the approver's queue instead of disappearing with the request.
 *
 * Everything is derived from rows the platform already keeps; nothing here writes.
 *
 * Failure modes: a read that throws propagates to the caller, which logs it and serves the rest of its
 * response without the signal (see boardQueue.loadQueue and the builder list route). No retry: the board
 * polls, so the next read is the retry.
 */
import { QueryTypes } from 'sequelize';

export type ReplyAuthor = 'requester' | 'team';
export interface LastMessage { by: ReplyAuthor; at: string }

/** Pure. Identities are emails; compared case-insensitively because two code paths write them. */
export function authorOf(author: string, requester: string): ReplyAuthor {
  return author.trim().toLowerCase() === requester.trim().toLowerCase() ? 'requester' : 'team';
}

/** Pure: the last message of a thread already in hand (oldest first or any order). */
export function lastMessageOf(messages: Array<{ author: string; at: string }>, requester: string): LastMessage | null {
  let last: { author: string; at: string } | null = null;
  for (const m of messages) if (!last || Date.parse(m.at) >= Date.parse(last.at)) last = m;
  return last ? { by: authorOf(last.author, requester), at: last.at } : null;
}

const iso = (v: Date | string): string => new Date(v).toISOString();

/** The last message on each request, in one query. `requesterOf` maps request id -> requester identity. */
export async function loadLastMessages(requesterOf: Map<string, string>): Promise<Map<string, LastMessage>> {
  const ids = [...requesterOf.keys()];
  if (!ids.length) return new Map();
  const { sequelize } = await import('../../config/database');
  // IN (:ids), never ANY(:ids): Sequelize expands an array replacement into a list, which ANY() rejects.
  const rows = await sequelize.query<{ change_request_id: string; author_identity: string; posted_at: Date | string }>(
    `SELECT DISTINCT ON (change_request_id) change_request_id, author_identity, posted_at
       FROM agent_domain_tool_request_messages
      WHERE change_request_id IN (:ids)
      ORDER BY change_request_id, posted_at DESC`,
    { replacements: { ids }, type: QueryTypes.SELECT },
  );
  const out = new Map<string, LastMessage>();
  for (const r of rows) {
    const id = String(r.change_request_id);
    out.set(id, { by: authorOf(r.author_identity, requesterOf.get(id) ?? ''), at: iso(r.posted_at) });
  }
  return out;
}

export interface ReplyWaiting {
  kind: 'tool' | 'change';
  id: string;
  title: string;
  from: string;
  context: string;
  status: string;
  repliedAt: string;
}

/** How far back a reply on a decided request still counts as waiting. Older ones are history, not work. */
export const REPLY_WINDOW_DAYS = 30;
/** A cap so a backlog can never turn the queue read into a page of hundreds. */
export const REPLY_LIMIT = 50;

/**
 * Decided requests (anything but `submitted`, which the queue already lists) whose LAST message is the
 * requester's, oldest reply first. A reply from Ali or Kes after it clears it, by construction.
 */
export async function loadRepliesWaiting(): Promise<ReplyWaiting[]> {
  const { sequelize } = await import('../../config/database');
  const rows = await sequelize.query<{ id: string; kind: string; title: string; domain_key: string; status: string;
    requested_by_identity: string; posted_at: Date | string }>(
    `SELECT r.id, r.kind, r.title, r.domain_key, r.status, r.requested_by_identity, m.posted_at
       FROM agent_domain_change_requests r
       JOIN LATERAL (
         SELECT author_identity, posted_at FROM agent_domain_tool_request_messages
          WHERE change_request_id = r.id ORDER BY posted_at DESC LIMIT 1
       ) m ON true
      WHERE r.status <> 'submitted'
        AND lower(m.author_identity) = lower(r.requested_by_identity)
        AND m.posted_at > now() - make_interval(days => :days)
      ORDER BY m.posted_at ASC
      LIMIT :limit`,
    { replacements: { days: REPLY_WINDOW_DAYS, limit: REPLY_LIMIT }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    kind: r.kind === 'tool' ? 'tool' : 'change', id: String(r.id), title: r.title, from: r.requested_by_identity,
    context: `agent domain ${r.domain_key}`, status: r.status, repliedAt: iso(r.posted_at),
  }));
}

/** What an approver needs from a TOOL request's detail row to understand the ask. `null` for a change request. */
export interface ToolSummary {
  toolName: string;
  purpose: string;
  taskUnblocked: string;
  manualToday: string;
  actsOnOutput: string;
  judgedThreshold: string;
  triedInProduct: string;
  missingFromProduct: string;
  neededBy: string;
}

export async function loadToolSummary(changeRequestId: string): Promise<ToolSummary | null> {
  const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
  const d = await Detail.findOne({ where: { change_request_id: changeRequestId } });
  if (!d) return null;
  return {
    toolName: d.tool_name, purpose: d.purpose, taskUnblocked: d.task_unblocked, manualToday: d.manual_today,
    actsOnOutput: d.acts_on_output, judgedThreshold: d.judged_threshold, triedInProduct: String(d.tried_in_product),
    missingFromProduct: d.missing_from_product, neededBy: String(d.needed_by),
  };
}
