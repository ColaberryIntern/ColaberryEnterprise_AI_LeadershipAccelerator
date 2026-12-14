import type { BoardIdentity } from './boardIdentity';
import type { LastMessage, ReplyWaiting } from './boardReplies';
import type { AllRequest } from './boardAllRequests';
// A static import ON PURPOSE: agentChangeRequestNoTrigger.test.ts scans static imports of the service, and this file is
// on its allowlist as a LISTING caller. A dynamic import would hide from that pin.
import { listAllChangeRequests } from '../agentDomain/agentChangeRequestService';
import { ownerContext } from './requestOwner';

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

/** `library` (LB2.5): a waiting Library share, only when the board asks for shares (`?shares=1`, C3). */
export type QueueKind = 'tool' | 'change' | 'gov_need' | 'library';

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
  /** The request's Basecamp ticket once opened (2026-12-02). Absent for a gov need. */
  ticketUrl?: string | null;
  /** A Library share only (LB2.5): its item, type, whether it updates a live item, and how many warnings its check found. */
  library?: { itemId: string; type: 'skill' | 'prompt'; update: boolean; warnings: number };
}

/** An extra source of queue items (LB2.5: Library shares). It fails on its own: logged, and every other request still loads. */
export type QueueSource = (who: BoardIdentity) => Promise<Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>>>;

/** A DECIDED request whose last word is the requester's: they answered after Ali or Kes decided (CC-20261201-4x3a). */
export interface QueueReply extends ReplyWaiting { fromName?: string }

/** One intern request of any stage, for the "All intern requests" strip on top of Work (CC-20261201-4x3a). */
export interface QueueAllItem extends AllRequest { fromName?: string; lastMessage: LastMessage | null; ticketUrl?: string | null }

/** One live gov contract, for its card in Needs you (2026-12-02). `projectId` is its delivery project id. */
export interface QueueGovItem {
  /** 2026-12-03: true until Ali or Kes decides to bid (boardGovDecision); the card says DECIDING and the Brief leads with the rubric. */
  deciding: boolean;
  /** 2026-12-03: the vetted bid this contract came from (its gws:<discovery uuid> key), or null. The board hands that bid's tab
   *  to the contract, so one task carries on from vetting to the proposal (Ali: "it should only be one task"). */
  bidId: string | null;
  projectId: string;
  title: string;
  agency: string | null;
  stage: string;
  closeDate: string | null;
  daysLeft: number | null;
  /** 5 days or fewer to close (boardGovBrief.isPriority): shown at the BOTTOM of Needs you. */
  priority: boolean;
  interns: string[];
  ticketUrl: string | null;
}

export interface QueueOut {
  items: QueueItem[];
  /**
   * Live gov contracts that have an intern on them (Ali 2026-12-02: "only show gov contracts that have been actually
   * assigned to an intern"). A contract with no intern yet is reached through its vetted bid or the Enterprise pages.
   */
  gov: QueueGovItem[];
  /** The morning Gov pursuit email's "Vetted: read these first" bids (boardVettedBids.ts). Empty when the read failed. */
  vetted: import('./boardVettedBids').QueueVettedItem[];
  staleCount: number;
  /** Every intern request still in motion, plus any changed in the last 30 days, newest change first. Empty when the read failed. */
  all: QueueAllItem[];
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
export function buildQueue(items: Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>>, now: number, replies: QueueReply[] = [], all: QueueAllItem[] = [], gov: QueueGovItem[] = [],
  vetted: import('./boardVettedBids').QueueVettedItem[] = []): QueueOut {
  const withAge = items.map((i) => {
    const t = i.waitingSince ? Date.parse(i.waitingSince) : NaN;
    const hours = Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 3_600_000)) : null;
    return { ...i, hoursWaiting: hours, stale: hours != null && hours >= STALE_HOURS };
  });
  withAge.sort((a, b) => (Number(b.stale) - Number(a.stale)) || ((b.hoursWaiting ?? -1) - (a.hoursWaiting ?? -1)) || a.id.localeCompare(b.id));
  // A contract card only once an intern is on it (Ali 2026-12-02).
  return { items: withAge, staleCount: withAge.filter((i) => i.stale).length, replies, all, gov: gov.filter((g) => g.interns.length > 0), vetted, elsewhere: ELSEWHERE };
}

/** Loads the live items. Each source fails on its own: a gov read that throws is logged and that source is skipped. */
export async function loadQueue(who: BoardIdentity, now = Date.now(), library?: QueueSource): Promise<QueueOut> {
  if (!who.isApprover) return loadGovQueue(who, now); // the gov team (not approvers): the gov half only, never shares
  const { sequelize } = await import('../../config/database');
  const rows = await listAllChangeRequests(sequelize, 'submitted');
  const everyRequest = await loadAllOrNone();
  const requesterOf = new Map<string, string>([...everyRequest.map((r): [string, string] => [r.id, r.from]),
    ...rows.map((r): [string, string] => [String(r.id), r.requested_by_identity])]);
  const { replies: waiting, last } = await loadReplySignals(requesterOf);
  const { requesterNames } = await import('./boardPeople');
  const nameOf = await requesterNames([...rows.map((r) => r.requested_by_identity), ...waiting.map((w) => w.from), ...everyRequest.map((r) => r.from),
    ...everyRequest.map((r) => r.owner ?? '').filter(Boolean)]);
  // AB4.1 (1.71.0): a tool request filed against a capability waits for its manager ("Do I need this tool?") before it is here.
  const { held, links, word } = await managerHolds(rows);
  const items: Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>> = rows.filter((r) => !held.has(String(r.id))).map((r) => ({
    kind: r.kind === 'tool' ? 'tool' : 'change', id: r.id, title: r.title, from: r.requested_by_identity, fromName: nameOf(r.requested_by_identity),
    context: [`agent domain ${r.domain_key}`, links.get(String(r.id))?.capabilityKey ? `capability ${links.get(String(r.id))!.capabilityKey}` : '', word(links.get(String(r.id)))].filter(Boolean).join(' · '),
    waitingSince: r.requested_at,
    decide: `/queue/${r.kind === 'tool' ? 'tool' : 'change'}/${r.id}/decide`,
    lastMessage: last.get(String(r.id)) ?? null,
  }));
  const tickets = await loadTicketUrls([...new Set([...rows.map((r) => String(r.id)), ...everyRequest.map((r) => r.id)])]);
  for (const i of items) i.ticketUrl = tickets.get(i.id) ?? null;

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
  if (library) items.push(...await libraryOrNone(library, who));
  const replies: QueueReply[] = waiting.map((w) => ({ ...w, fromName: nameOf(w.from) }));
  // CC-20261212-knae: an approved change still being built says who owns it and when it is due, in the line the board
  // already renders, so the Tab Board shows it with no extension release.
  const all: QueueAllItem[] = everyRequest.map((r) => ({ ...r, fromName: nameOf(r.from), lastMessage: last.get(r.id) ?? null, ticketUrl: tickets.get(r.id) ?? null,
    ...(r.owner ? { context: `${r.context} · ${ownerContext(nameOf(r.owner) || r.owner, r.ownerDueOn ?? null)}` } : {}),
    ...(r.ticketDone ? { context: `${r.context} · ticket done` } : {}) }));
  const { vettedBids } = await import('./boardVettedBids');
  return buildQueue(items, now, replies, all, await govCards(lines), await vettedBids(now));
}

type Link = import('./capabilityRequests').RequestLink;
/** The requests held for a manager, every request's capability link, and the manager's word. A failure holds nothing back (logged). */
async function managerHolds(rows: ReadonlyArray<{ id: string; kind: string; domain_key: string }>): Promise<{ held: Set<string>; links: Map<string, Link>; word: (l: Link | undefined) => string | null }> {
  try {
    const m = await import('./capabilityRequests');
    const { DOMAINS_WITHOUT_ROLE } = await import('./roleTabs');
    const out = await m.heldIds(rows.map((r) => ({ id: String(r.id), kind: r.kind, status: 'submitted', domain_key: r.domain_key })), DOMAINS_WITHOUT_ROLE);
    return { ...out, word: m.managerWord };
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_manager_holds_failed', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return { held: new Set(), links: new Map(), word: () => null };
  }
}

/**
 * v1.40.0: the gov team who are not approvers (Ram, the gov lead) see the gov half only: every live contract with an intern and
 * every vetted bid. No intern requests and no gov approval/pricing needs (those stay with the approvers).
 */
export async function loadGovQueue(who: BoardIdentity, now = Date.now()): Promise<QueueOut> {
  const { govContractsFor } = await import('./boardGovService');
  const lines = (await govContractsFor(who)).contracts.filter((c) => c.deliveryProjectId);
  const { vettedBids } = await import('./boardVettedBids');
  return buildQueue([], now, [], [], await govCards(lines), await vettedBids(now));
}

/**
 * Library shares (LB2.5), read on their own: a failure (a missing Library table, a database error) costs the shares and logs
 * its class and SQL code, never the queue. The next poll retries.
 */
async function libraryOrNone(source: QueueSource, who: BoardIdentity): Promise<Array<Omit<QueueItem, 'hoursWaiting' | 'stale'>>> {
  try {
    return await source(who);
  } catch (err) {
    const e = (typeof err === 'object' && err !== null ? err : {}) as { name?: unknown; parent?: { code?: unknown } };
    console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'board_queue_library_failed', outcome: 'partial',
      error_class: typeof e.name === 'string' ? e.name : 'UnknownError', context: { sql_code: String(e.parent?.code ?? '').slice(0, 8) || null } }));
    return [];
  }
}

/** The contract cards, each with its stored list link (board_tickets 'gov'). The link read fails on its own, logged. */
async function govCards(lines: Array<import('./boardGovService').GovContractLine>): Promise<QueueGovItem[]> {
  if (!lines.length) return [];
  const { isPriority } = await import('./boardGovBrief');
  let links = new Map<string, string>();
  try {
    const { ticketUrls } = await import('./ticketStore');
    links = await ticketUrls('gov', lines.map((l) => l.deliveryProjectId!));
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_gov_tickets_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
  }
  // 2026-12-03: deciding until Ali or Kes decides to bid; if that read fails, only a qualifying contract shows as deciding (as before).
  const { decidedSet, isDeciding } = await import('./boardGovDecision');
  const decided = await decidedSet(lines.map((l) => l.deliveryProjectId!));
  return lines.map((l) => ({ projectId: l.deliveryProjectId!, title: l.title, agency: l.agency, stage: l.stage, closeDate: l.closeDate,
    daysLeft: l.daysLeft, priority: isPriority(l.daysLeft), interns: l.interns.map((i) => i.name), ticketUrl: links.get(l.deliveryProjectId!) ?? null,
    deciding: decided ? isDeciding(l.stage, decided.get(l.deliveryProjectId!)) : l.stage === 'qualifying', bidId: bidIdOf(l.key) }));
}

/** PURE. The discovery id of the vetted bid a contract came from: only a decoupled gws:<uuid> key has one (govPipeline assignedOpportunityUuids). */
export function bidIdOf(key: string | null | undefined): string | null {
  const m = /^gws:([0-9a-f-]{36})$/i.exec(String(key ?? ''));
  return m ? m[1] : null;
}

/** The stored ticket links (board_tickets), read on their own: a failure costs the links and logs, never the queue. */
async function loadTicketUrls(ids: string[]): Promise<Map<string, string>> {
  try {
    const { ticketUrls } = await import('./ticketStore');
    return await ticketUrls('request', ids);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_tickets_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    return new Map();
  }
}

/** Every intern request, read on its own: a failure costs the overview and logs, never the queue. The next poll retries. */
async function loadAllOrNone(): Promise<AllRequest[]> {
  try {
    const { loadAllRequests } = await import('./boardAllRequests');
    return await loadAllRequests();
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_queue_all_requests_failed', error_class: (err as Error)?.name ?? 'UnknownError' }));
    return [];
  }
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
