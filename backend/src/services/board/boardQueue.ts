import type { BoardIdentity } from './boardIdentity';
import type { LastMessage, ReplyWaiting } from './boardReplies';
// A static import ON PURPOSE: agentChangeRequestNoTrigger.test.ts scans static imports of the service, and this file is
// on its allowlist as a LISTING caller. A dynamic import would hide from that pin.
import { listAllChangeRequests } from '../agentDomain/agentChangeRequestService';

/**
 * The approver's queue on the Tab Board (TB1.4, CC-20261130-u0st): one list, oldest first, across the EXISTING queues.
 *
 *   tool / change   submitted rows of agent_domain_change_requests (listAllChangeRequests), decided on the board through
 *                   the same decide controllers the admin screen uses
 *   gov             open gov needs only an approver may answer (approvals and pricing), resolved through
 *                   resolveProjectNeed with canApprove (the admin twin)
 * Items a board verb cannot decide yet (capability confirmation needs a super_admin actor; qualification, library,
 * document, evidence, Gold sign-off, mark-submitted and case-study approvals live inside admin route handlers) are not
 * listed as items: the queue carries links to the Enterprise screens where they are decided (assumption A6, logged):
 * capability board, gov qualification, the company dossier, each contract's internship page (documents, evidence,
 * Gold, mark submitted) and case studies.
 *
 * Stale: anything waiting more than 48 hours is flagged and sorts to the top (Ali's Mollick check, 2026-11-30: the
 * approver is the bottleneck, so the oldest wait is the first thing shown).
 */
export const STALE_HOURS = 48;

export type QueueKind = 'tool' | 'change' | 'gov_need';

export interface QueueItem {
  kind: QueueKind;
  id: string;
  title: string;
  /** Who is waiting: the requester identity, or the contract for a gov need. */
  from: string;
  /** The requester's name when one is on record. Never set for a gov need: a contract asks for it, not a person. */
  fromName?: string;
  context: string;
  waitingSince: string | null;
  hoursWaiting: number | null;
  stale: boolean;
  /** Where the decision is made: the board verb path, relative to /api/board. */
  decide: string;
  /** Who wrote last on the request's thread (CC-20261201-4x3a). Absent for a gov need, which has no thread. */
  lastMessage?: LastMessage | null;
}

/** A DECIDED request whose last word is the requester's: they answered after Ali or Kes decided (CC-20261201-4x3a). */
export interface QueueReply extends ReplyWaiting { fromName?: string }

export interface QueueOut {
  items: QueueItem[];
  staleCount: number;
  /** Replies waiting on an approver for requests already decided, oldest first. Empty when the read failed. */
  replies: QueueReply[];
  elsewhere: Array<{ label: string; url: string }>;
}

const ENTERPRISE = 'https://enterprise.colaberry.ai';
export const ELSEWHERE: QueueOut['elsewhere'] = [
  // Paths checked against frontend/src/routes on 2026-11-30.
  { label: 'Capability confirmations', url: `${ENTERPRISE}/admin/capability-board` },
  { label: 'Gov qualification approvals', url: `${ENTERPRISE}/admin/gov-qualification` },
  { label: 'Company library facts pending approval', url: `${ENTERPRISE}/admin/gov-dossier` },
  { label: 'Gov documents, evidence, Gold, mark submitted (per contract)', url: `${ENTERPRISE}/admin/internship` },
  { label: 'Case studies to publish', url: `${ENTERPRISE}/admin/case-studies` },
];

/** Pure: merge, flag stale, sort stale-first then oldest-first (unknown age last). */
export function buildQueue(items: Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>>, now: number, replies: QueueReply[] = []): QueueOut {
  const withAge = items.map((i) => {
    const t = i.waitingSince ? Date.parse(i.waitingSince) : NaN;
    const hours = Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 3_600_000)) : null;
    return { ...i, hoursWaiting: hours, stale: hours != null && hours >= STALE_HOURS };
  });
  withAge.sort((a, b) => (Number(b.stale) - Number(a.stale)) || ((b.hoursWaiting ?? -1) - (a.hoursWaiting ?? -1)) || a.id.localeCompare(b.id));
  return { items: withAge, staleCount: withAge.filter((i) => i.stale).length, replies, elsewhere: ELSEWHERE };
}

/** Loads the live items. Each source fails on its own: a gov read that throws is logged and that source is skipped. */
export async function loadQueue(who: BoardIdentity, now = Date.now()): Promise<QueueOut> {
  const { sequelize } = await import('../../config/database');
  const rows = await listAllChangeRequests(sequelize, 'submitted');
  const { replies: waiting, last } = await loadReplySignals(new Map(rows.map((r) => [String(r.id), r.requested_by_identity])));
  const { requesterNames } = await import('./boardPeople');
  const nameOf = await requesterNames([...rows.map((r) => r.requested_by_identity), ...waiting.map((w) => w.from)]);
  const items: Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>> = rows.map((r) => ({
    kind: r.kind === 'tool' ? 'tool' : 'change', id: r.id, title: r.title, from: r.requested_by_identity, fromName: nameOf(r.requested_by_identity),
    context: `agent domain ${r.domain_key}`, waitingSince: r.requested_at,
    decide: `/queue/${r.kind === 'tool' ? 'tool' : 'change'}/${r.id}/decide`,
    lastMessage: last.get(String(r.id)) ?? null,
  }));

  const { govContractsFor } = await import('./boardGovService');
  const { collectProjectNeeds } = await import('../factory/proposal/collectProjectNeeds');
  const { isPricingNeed } = await import('../factory/proposal/aggregateNeeds');
  const lines = (await govContractsFor(who)).contracts.filter((c) => c.deliveryProjectId);
  for (const l of lines) {
    try {
      const needs = await collectProjectNeeds(l.deliveryProjectId!);
      for (const n of needs.filter((x) => x.kind === 'approval' || isPricingNeed(x))) {
        items.push({ kind: 'gov_need', id: `${l.deliveryProjectId}:${n.key}`, title: n.ask, from: l.title,
          context: `gov contract ${l.title}`, waitingSince: l.updatedAt, decide: `/gov/${l.deliveryProjectId}/needs/${encodeURIComponent(n.key)}/resolve` });
      }
    } catch (err) {
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_gov_source_failed', error_class: (err as Error)?.name ?? 'UnknownError', context: { project: l.deliveryProjectId } }));
    }
  }
  const replies: QueueReply[] = waiting.map((w) => ({ ...w, fromName: nameOf(w.from) }));
  return buildQueue(items, now, replies);
}

/**
 * The reply signals, read on their own: a failure costs the signals and logs, never the queue (the same rule as the
 * gov source above). The next poll is the retry.
 */
async function loadReplySignals(requesterOf: Map<string, string>): Promise<{ replies: ReplyWaiting[]; last: Map<string, LastMessage> }> {
  try {
    const { loadRepliesWaiting, loadLastMessages } = await import('./boardReplies');
    return { replies: await loadRepliesWaiting(), last: await loadLastMessages(requesterOf) };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_replies_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    return { replies: [], last: new Map() };
  }
}
