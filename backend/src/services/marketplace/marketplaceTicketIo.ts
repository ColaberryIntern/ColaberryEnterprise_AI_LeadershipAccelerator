/**
 * marketplaceTicketIo - production I/O for marketplaceTicket (MK2.3, CC-20261206-ab28): the Basecamp writers for the
 * Marketplace Builds project, the ticket store, the Brief poster with marketplace deps, and the one-process inflight
 * guard. Dynamic imports, so route tests can mock each piece and nothing here opens a connection at import time.
 *
 * The Brief goes up through board/boardBriefTicket.postBriefWith (claim key, PDF + HTML, release on failure), with a
 * comment writer bound to the MARKETPLACE project, never the gov one. The page is always the 'basecamp' copy
 * (our data only); a board-supplied page is never accepted here, so job text can never reach Basecamp that way.
 */
import type { BriefDeps, BriefPostOutcome, BriefReason } from '../board/boardBriefTicket';
import { esc } from '../board/boardBriefHtml';
import { ensureMarketplaceTicketWith, type MarketTicketDeps, type MarketTicketOutcome } from './marketplaceTicket';

export async function marketplaceBriefDeps(): Promise<BriefDeps> {
  const store = await import('../board/ticketStore');
  const mb = await import('../ops/marketplaceBasecamp');
  const { renderBriefPdf } = await import('../board/boardBriefPdf');
  const { loadBriefData } = await import('./marketplaceBriefData');
  const { marketplaceBriefSubject } = await import('./marketplaceBrief');
  return {
    ticket: (type, id) => store.getTicket(type, id),
    load: async (_type, id) => { const d = await loadBriefData(id); return d ? marketplaceBriefSubject(d) : null; },
    claim: (t, k) => store.claimEvent(t, k),
    release: (t, k) => store.releaseEvent(t, k),
    pdf: renderBriefPdf,
    upload: mb.uploadAttachment,
    comment: (todoId, html) => mb.postComment(todoId, html),
    now: () => new Date(),
  };
}

export async function postMarketplaceBrief(id: string, reason: BriefReason, by: string): Promise<BriefPostOutcome> {
  const { postBriefWith } = await import('../board/boardBriefTicket');
  return postBriefWith('marketplace', id, reason, by, await marketplaceBriefDeps());
}

export async function defaultTicketDeps(): Promise<MarketTicketDeps> {
  const store = await import('../board/ticketStore');
  const mb = await import('../ops/marketplaceBasecamp');
  const repo = await import('./opportunityRepo');
  const { briefLoadDeps } = await import('./marketplaceBriefData');
  const { renderBriefPdf } = await import('../board/boardBriefPdf');
  const { scoreCardPage } = await import('./marketplaceScoreCard');
  return {
    opportunity: (id) => repo.getOpportunity(id),
    services: (ids) => (ids.length ? briefLoadDeps.services(ids) : Promise.resolve([])),
    stored: (id) => store.getTicket('marketplace', id),
    posted: (ticketId) => store.postedKeys(ticketId),
    findList: (marker) => mb.findListByMarker(marker),
    getList: (listId) => mb.getList(listId),
    createList: (name, description) => mb.createList(name, description),
    todos: (listId) => mb.todosIn(listId),
    createTodo: (listId, t) => mb.createTodo(listId, t),
    personId: (email) => mb.personIdFor(email),
    save: (t) => store.saveTicket(t),
    saveBcList: (id, listId, url) => repo.saveBcList(id, listId, url),
    transition: (id, to, actor, note) => repo.transitionOpportunity(id, to, actor, note),
    postBrief: (id, by) => postMarketplaceBrief(id, 'initial', by),
    async postScoreCard(todoId, o) {
      const page = scoreCardPage(o, new Date());
      const sgid = await mb.uploadAttachment(`score-card-${o.sourceJobId.replace(/[^A-Za-z0-9~-]/g, '')}.pdf`, await renderBriefPdf(page.html), 'application/pdf');
      await mb.postComment(todoId, `<div><strong>📊 Score card</strong>: ${esc(o.score ?? 'not scored')} out of 100${o.band ? ` (${esc(o.band)})` : ''}.</div><bc-attachment sgid="${sgid}"></bc-attachment>`);
    },
    claim: (t, k) => store.claimEvent(t, k),
    release: (t, k) => store.releaseEvent(t, k),
    close: (todoId) => mb.closeThroughGate(todoId),
    project: () => mb.marketplaceProject(),
    now: () => new Date(),
  };
}

const inflight = new Map<string, Promise<MarketTicketOutcome>>();

/** Open (or finish opening) one opportunity. Two presses at once in this process share ONE run. */
export async function ensureMarketplaceTicket(id: string, actorEmail: string, deps?: MarketTicketDeps): Promise<MarketTicketOutcome> {
  const running = inflight.get(id);
  if (running) return running;
  const p = (async () => ensureMarketplaceTicketWith(id, actorEmail, deps ?? await defaultTicketDeps()))();
  inflight.set(id, p);
  try { return await p; } finally { inflight.delete(id); }
}
