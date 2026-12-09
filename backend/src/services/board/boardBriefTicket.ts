/**
 * boardBriefTicket (2026-12-02, Ali): "post the brief on the ticket for all internship projects and then add a button
 * ... that will allow it to post an updated copy of the brief to bc that way they can decide when the updates are
 * posted instead of doing it every time or randomly".
 *
 *   'initial'  posted ONCE per ticket, right after the ticket is opened or adopted (and by the backfill). Keyed
 *              `brief:initial` in board_ticket_events, so a second call is 'already' and posts nothing.
 * 2026-12-02 (Ali: "The Post Brief should be the exact same thing you would get if you clicked on the Brief button"): the
 * board sends the page its 📋 Brief button shows (`pageHtml`), and that page is what goes up (PDF rendered from it, plus
 * the HTML). The server's own render (boardBriefHtml) is the fallback for a board that sends none, and the backfill.
 *
 *   'manual'   the board's "Post Brief" button: a fresh copy each press, with a one-minute guard key
 *              (`brief:manual:<minute>`) so a double click posts once.
 *
 * Failure path: the claim comes first; if anything after it fails (load, upload, comment) the claim is released so the
 * next press (or the next ticket open, for 'initial') tries again, and the error goes to the caller (the route logs it;
 * the ticket hook logs and moves on: a Brief never blocks opening a ticket). A PDF that fails to render does not stop
 * the post: the HTML Brief goes alone, saying so. No automatic retry, no loop.
 */
import { briefPage, briefComment, centralStamp, type BriefSubject } from './boardBriefHtml';
import type { StoredTicket, SubjectType } from './ticketStore';

export type BriefReason = 'initial' | 'manual';
export type BriefPostOutcome = 'posted' | 'already' | 'no_ticket' | 'not_found';

export interface BriefDeps {
  ticket(type: SubjectType, id: string): Promise<StoredTicket | null>;
  load(type: SubjectType, id: string): Promise<BriefSubject | null>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  pdf(html: string): Promise<Buffer>;
  upload(name: string, bytes: Buffer, type: string): Promise<string>;
  comment(todoId: string, html: string): Promise<void>;
  now(): Date;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'brief';
const log = (level: 'info' | 'warn', event: string, extra: Record<string, unknown>) =>
  (level === 'warn' ? console.warn : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...extra }));

/** The flow with its I/O injected. */
export async function postBriefWith(type: SubjectType, id: string, reason: BriefReason, by: string, deps: BriefDeps, pageHtml?: string): Promise<BriefPostOutcome> {
  const ticket = await deps.ticket(type, id);
  if (!ticket) return 'no_ticket';
  const now = deps.now();
  const key = reason === 'initial' ? 'brief:initial' : `brief:manual:${Math.floor(now.getTime() / 60_000)}`;
  if (!(await deps.claim(ticket.id, key))) return 'already';
  try {
    const subject = await deps.load(type, id);
    if (!subject) { await deps.release(ticket.id, key); return 'not_found'; }
    const rendered = briefPage(subject, now);
    const { title, headline } = rendered;
    const html = pageHtml && pageHtml.trim() ? pageHtml : rendered.html;
    const stamp = now.toISOString().slice(0, 10);
    let pdf: Buffer | null = null;
    try { pdf = await deps.pdf(html); } catch (err) {
      log('warn', 'board_brief_pdf_failed', { outcome: 'partial', error_class: (err as Error)?.name ?? 'UnknownError', context: { type, id } });
    }
    const sgids: string[] = [];
    const name = `${slug(title)}-brief-${stamp}`;
    if (pdf) sgids.push(await deps.upload(`${name}.pdf`, pdf, 'application/pdf'));
    sgids.push(await deps.upload(`${name}.html`, Buffer.from(html, 'utf8'), 'text/html'));
    await deps.comment(ticket.todoId, briefComment({ first: reason === 'initial', by, headline, asOf: centralStamp(now), sgids, pdfFailed: !pdf }));
    log('info', 'board_brief_posted', { outcome: 'success', context: { type, id, reason } });
    return 'posted';
  } catch (err) {
    await deps.release(ticket.id, key).catch((e) => log('warn', 'board_brief_release_failed', { outcome: 'failure', error_class: (e as Error)?.name ?? 'UnknownError', context: { type, id } }));
    throw err;
  }
}

/** The gov Brief as the project team (interns included) may read it: no bid decision, no pricing or approval needs. */
const TEAM_VIEW = { email: 'board-ticket@colaberry.com', name: 'Board', known: true, isApprover: false, sections: ['gov_contracts'],
  govMember: false, govProjects: [] as string[], agentDomains: [] as string[], govTeam: true };

/** A contract's Brief as its Basecamp list may show it (interns follow it): the board renders its Post Brief page from this. */
export async function loadTeamGovBrief(id: string): Promise<Omit<import('./boardGovBrief').GovBrief, 'decision' | 'rubric' | 'deciding'> | null> {
  const { loadGovBrief } = await import('./boardGovBrief');
  const b = await loadGovBrief(TEAM_VIEW, id);
  if (!b) return null;
  const { decision: _omit, rubric: _rubric, deciding: _deciding, ...brief } = b; // never on an intern-visible ticket (the rubric holds the bid call)
  return brief;
}

/** GP2: the contract's "From Basecamp" feed for the Brief (the board's one cache). Any failure → null: no section, the Brief still posts. */
export async function briefFeed(id: string): Promise<import('./govBcFeed').BcFeed | null> {
  try { return await (await import('./govBcFeed')).govBcFeed().feed(id); } catch (err) {
    log('warn', 'board_brief_feed_failed', { outcome: 'partial', error_class: (err as Error)?.name ?? 'UnknownError', context: { id } });
    return null;
  }
}

/**
 * GP5: what Post Brief puts on a gov contract's to-do is its PACKAGE BRIEF (the same page the board's Brief opens, built on
 * the server from the team view of the record, never the page a client sends). Null: not a gov contract (404). A record that
 * cannot be read throws, so the claim is released and the press answers 500 ("press again"): the error page is never posted.
 * GP5b: a RETIRED contract is null too (404): its brief is never posted.
 */
export async function govPackageSubject(id: string, deps?: import('./govPackageBriefLoad').PackageDeps): Promise<BriefSubject | null> {
  const { loadPackageBrief, defaultPackageDeps } = await import('./govPackageBriefLoad');
  const out = await loadPackageBrief(id, deps ?? defaultPackageDeps());
  if (out.status === 'not_found' || out.status === 'retired') return null;
  if (out.status === 'unavailable') throw Object.assign(new Error('the contract record could not be read'), { name: 'UpstreamUnavailable' });
  const { render } = out;
  return { type: 'package', render: () => render };
}

export async function defaultBriefDeps(): Promise<BriefDeps> {
  const store = await import('./ticketStore');
  const ops = await import('../ops/internRequestTickets');
  const { bcUploadAttachment } = await import('../ops/basecampClient');
  const { renderBriefPdf } = await import('./boardBriefPdf');
  return {
    ticket: (type, id) => store.getTicket(type, id),
    load: async (type, id) => {
      if (type === 'gov') return govPackageSubject(id);
      if (type === 'marketplace') { // MK2.3: the Basecamp copy (our data only); marketplace posts normally use marketplaceBriefDeps
        const { loadBriefData } = await import('../marketplace/marketplaceBriefData');
        const { marketplaceBriefSubject } = await import('../marketplace/marketplaceBrief');
        const d = await loadBriefData(id);
        return d ? marketplaceBriefSubject(d) : null;
      }
      const { default: ChangeRequest } = await import('../../models/AgentDomainChangeRequest');
      const row = await ChangeRequest.findByPk(id);
      if (!row) return null;
      const r = row.get({ plain: true }) as unknown as Parameters<typeof import('./boardTrack').trackAgentRequest>[0];
      const { trackAgentRequest } = await import('./boardTrack');
      const { requesterNames } = await import('./boardPeople');
      const who = r.requested_by_identity || '';
      const requesterName = who ? (await requesterNames([who]))(who) || null : null;
      return { type: 'request', track: await trackAgentRequest(r, { withMessages: true }), requesterName };
    },
    claim: (t, k) => store.claimEvent(t, k),
    release: (t, k) => store.releaseEvent(t, k),
    pdf: renderBriefPdf,
    upload: bcUploadAttachment,
    comment: async (todoId, html) => { await ops.postComment(todoId, html); },
    now: () => new Date(),
  };
}

export async function postBrief(type: SubjectType, id: string, reason: BriefReason, by: string, pageHtml?: string): Promise<BriefPostOutcome> {
  return postBriefWith(type, id, reason, by, await defaultBriefDeps(), pageHtml);
}

/** The ticket hook: the first Brief right after a ticket is opened or adopted. Never throws, never blocks the caller. */
export function postInitialBriefSoon(type: SubjectType, id: string, by: string): void {
  void postBrief(type, id, 'initial', by).catch((err) =>
    log('warn', 'board_brief_initial_failed', { outcome: 'failure', error_class: (err as Error)?.name ?? 'UnknownError', context: { type, id } }));
}
