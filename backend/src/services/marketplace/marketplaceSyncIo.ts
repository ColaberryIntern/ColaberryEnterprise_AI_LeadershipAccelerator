/**
 * marketplaceSyncIo - production I/O for the MK3.1 status sync (marketplaceSync.ts), CC-20261206-ab28.
 *
 *   syncOpportunity(id)   run the sync for one opportunity (after a status change, and on Retry sync)
 *   syncTicketForJob(t)   the 15-minute board ticket sync's entry for a marketplace ticket (ticketSync.ts)
 *   syncStates(ids)       the tab's indicator for many rows at once: three queries, no Basecamp call
 *
 * Basecamp calls go through the Marketplace Builds writers (marketplaceBasecamp: 30 s timeout, capped retries, logged,
 * tokens never logged). PDFs are rendered with the board Brief renderer. Dynamic imports, so tests mock each piece.
 */
import type { StoredTicket } from '../board/ticketStore';
import { syncOpportunityWith, syncState, type MarketSyncDeps, type SyncRun, type SyncState, type Transition } from './marketplaceSync';
import { platformName } from './marketplaceTicket';
import type { SyncLabel } from './marketplaceSyncRender';

type TransitionRow = { id: string; opportunity_id: string; from_status: string | null; to_status: string; actor: string; note: string | null; created_at: Date | string };
const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();
const toTransition = (r: TransitionRow): Transition => ({ id: String(r.id), from: r.from_status ?? 'new', to: r.to_status, actor: r.actor, note: r.note, at: iso(r.created_at) });

async function transitionsFor(ids: string[]): Promise<Map<string, Transition[]>> {
  const out = new Map<string, Transition[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const rows = await sequelize.query<TransitionRow>(
    `SELECT id, opportunity_id, from_status, to_status, actor, note, created_at FROM marketplace_opportunity_events
      WHERE opportunity_id IN (:ids) ORDER BY created_at, id`, { replacements: { ids }, type: QueryTypes.SELECT });
  for (const r of rows) out.get(String(r.opportunity_id))?.push(toTransition(r));
  return out;
}

export async function marketSyncDeps(): Promise<MarketSyncDeps> {
  const store = await import('../board/ticketStore');
  const mb = await import('../ops/marketplaceBasecamp');
  const { renderBriefPdf } = await import('../board/boardBriefPdf');
  return {
    transitions: async (id) => (await transitionsFor([id])).get(id) ?? [],
    posted: (ticketId) => store.postedKeys(ticketId),
    claim: (ticketId, key) => store.claimEvent(ticketId, key),
    release: (ticketId, key) => store.releaseEvent(ticketId, key),
    todos: (listId) => mb.todosIn(listId),
    async note(todoId, html, pdfs) {
      const sgids: string[] = [];
      for (const p of pdfs) sgids.push(await mb.uploadAttachment(p.name, await renderBriefPdf(p.html), 'application/pdf'));
      await mb.postComment(todoId, html + sgids.map((s) => `<bc-attachment sgid="${s}"></bc-attachment>`).join(''));
    },
    close: (todoId) => mb.closeThroughGate(todoId),
  };
}

const labelOf = (o: { source: string; sourceJobId: string }): SyncLabel => ({ platform: platformName(o.source), jobId: o.sourceJobId });

/** One opportunity. null when it has no Basecamp list yet (nothing to keep in step) or does not exist. */
export async function syncOpportunity(id: string, deps?: MarketSyncDeps): Promise<SyncRun | null> {
  const { getTicket } = await import('../board/ticketStore');
  const { getOpportunity } = await import('./opportunityRepo');
  const [t, o] = await Promise.all([getTicket('marketplace', id), getOpportunity(id)]);
  if (!t || !o) return null;
  return syncOpportunityWith(t, labelOf(o), deps ?? await marketSyncDeps(), new Date());
}

/** The 15-minute job's hook (ticketSync SyncDeps.marketplace): returns how many Basecamp writes it made. */
export async function syncTicketForJob(t: StoredTicket): Promise<number> {
  const { getOpportunity } = await import('./opportunityRepo');
  const o = await getOpportunity(t.subjectId);
  if (!o) return 0;
  return (await syncOpportunityWith(t, labelOf(o), await marketSyncDeps(), new Date())).written;
}

/** Indicator per opportunity id (only those with a Basecamp list appear). Keys and transitions only; no Basecamp call. */
export async function syncStates(opps: Array<{ id: string; source: string; sourceJobId: string }>): Promise<Map<string, SyncState>> {
  const out = new Map<string, SyncState>();
  if (!opps.length) return out;
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const ids = opps.map((o) => o.id);
  const tickets = await sequelize.query<{ id: string; subject_id: string }>(
    `SELECT id, subject_id FROM board_tickets WHERE subject_type = 'marketplace' AND subject_id IN (:ids)`, { replacements: { ids }, type: QueryTypes.SELECT });
  if (!tickets.length) return out;
  const keys = await sequelize.query<{ ticket_id: string; event_key: string }>(
    `SELECT ticket_id, event_key FROM board_ticket_events WHERE ticket_id IN (:t)`, { replacements: { t: tickets.map((x) => x.id) }, type: QueryTypes.SELECT });
  const transitions = await transitionsFor(tickets.map((x) => String(x.subject_id)));
  const byOpp = new Map(opps.map((o) => [o.id, o]));
  for (const tk of tickets) {
    const o = byOpp.get(String(tk.subject_id));
    if (!o) continue;
    const done = new Set(keys.filter((k) => String(k.ticket_id) === String(tk.id)).map((k) => k.event_key));
    out.set(o.id, syncState(transitions.get(o.id) ?? [], done, labelOf(o)));
  }
  return out;
}
