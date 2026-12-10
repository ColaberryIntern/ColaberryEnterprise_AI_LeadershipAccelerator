/**
 * boardBriefHtml (2026-12-02, Ali: "post the brief on the ticket for all internship projects", with a button to post an
 * updated copy). PURE: turns a Brief (an intern request's tracker, or a gov contract's Brief as the project team may
 * see it) into ONE self-contained, printable HTML page (the PDF is rendered from the same page) plus the short comment
 * that carries it on the Basecamp ticket.
 *
 * Intern-visible by design: the gov page never carries the bid decision, pricing or approvals (the caller strips them
 * and the renderer has no field for them).
 */
import type { AgentTrack } from './boardTrack';
import type { GovBrief } from './boardGovBrief';
import type { BcFeed } from './govBcFeed';

export type BriefSubject =
  | { type: 'request'; track: AgentTrack; requesterName: string | null }
  | { type: 'gov'; brief: Omit<GovBrief, 'decision'>; basecamp?: BcFeed | null }
  // MK2.2 (Marketplace Intake): a marketplace opportunity renders itself (services/marketplace/marketplaceBrief.ts), so this
  // file never imports the marketplace modules (they import esc/briefDocument from here; no cycle).
  | { type: 'marketplace'; render(now: Date): BriefRender }
  // GP5: a gov contract's Package Brief renders itself (govPackageBrief.ts), so Post Brief posts exactly the page Brief opens.
  | { type: 'package'; render(now: Date): BriefRender };

export interface BriefRender { title: string; html: string; headline: string }

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const CSS = `body{font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a2433;background:#fff;margin:0;padding:28px 32px;max-width:900px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;color:#1f3a5f;border-bottom:1px solid #d9e1ea;padding-bottom:4px}
.sub{color:#5b6b7f;margin:0 0 14px}.kpis{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0}.kpi{border:1px solid #d9e1ea;border-radius:8px;padding:8px 12px;min-width:120px}
.kpi b{display:block;font-size:18px}.kpi span{color:#5b6b7f;font-size:12px}.now{background:#f2f6fb;border-left:4px solid #1f3a5f;padding:10px 14px;border-radius:4px}
ul{margin:4px 0 0 18px;padding:0}li{margin:2px 0}.msg{border-top:1px solid #eef2f6;padding:6px 0}.who{color:#5b6b7f;font-size:12px}
.bar{height:8px;background:#e6ecf2;border-radius:4px;overflow:hidden}.bar i{display:block;height:100%;background:#2e7d4f}.foot{margin-top:26px;color:#8090a3;font-size:12px}`;

/** The shared page shell: same CSS and footer for every Brief, so SYNAPSE and Basecamp show one look. */
export const briefDocument = (title: string, body: string, asOf: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body>${body}<p class="foot">Brief as of ${esc(asOf)} (Central). Posted from the Tab Board; the board keeps the live version.</p></body></html>`;

const TURN: Record<AgentTrack['turn'], string> = { approver: 'Ali or Kes', requester: 'The intern', platform: 'The platform', nobody: 'Nobody' };
/** A date-ish value (string, Date or null; Sequelize hands back Dates) as YYYY-MM-DD, or ''. */
export function day(v: unknown): string {
  if (v == null || v === '') return '';
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v).slice(0, 10) : d.toISOString().slice(0, 10);
}
export const kpi = (label: string, value: string) => `<div class="kpi"><b>${esc(value)}</b><span>${esc(label)}</span></div>`;
export const list = (items: readonly string[]) => (items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p>None.</p>');

/** Central time, readable: "Dec 2, 2026, 3:40 PM". */
export function centralStamp(d: Date): string {
  return d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function requestPage(s: Extract<BriefSubject, { type: 'request' }>, asOf: string): { title: string; html: string; headline: string } {
  const t = s.track;
  const kind = t.kind === 'tool' ? 'Tool request' : 'Change request';
  const title = `${kind}: ${t.title}`;
  const msgs = t.messages.slice(-8).map((m) => `<div class="msg"><div class="who">${esc(m.author)} · ${esc(day(m.at))}</div>${esc(String(m.body ?? '').slice(0, 1500))}</div>`).join('');
  const tool = t.toolRequest ? `<h2>The tool</h2><pre style="white-space:pre-wrap;font:inherit">${esc(JSON.stringify(t.toolRequest, null, 2)).slice(0, 3000)}</pre>` : '';
  const body = `<h1>${esc(title)}</h1><p class="sub">${esc([t.domainKey && `agent domain ${t.domainKey}`, s.requesterName && `requested by ${s.requesterName}`].filter(Boolean).join(' · '))}</p>
<div class="now"><b>Where it stands:</b> ${esc(t.whereItStands)}</div>
<div class="kpis">${kpi('Status', t.status)}${kpi('Whose turn', TURN[t.turn])}${kpi('Requested', day(t.requestedAt) || 'unknown')}${kpi('Messages', String(t.messages.length))}</div>
<h2>What was asked</h2><p>${esc(t.description || 'No description was written.')}</p>${tool}
<h2>Decisions</h2>${list(t.decisions.map((d) => [d.verb, day(d.decided_at), d.reason, d.missing_field && `missing: ${d.missing_field}`, d.assigned_tool_name && `tool: ${d.assigned_tool_name}`].filter(Boolean).map(String).join(' · ')))}
<h2>Latest on the thread</h2>${msgs || '<p>No messages yet.</p>'}
<h2>Scope</h2><p>This ticket is ONLY for this request; anything else gets its own request.</p>`;
  return { title, html: briefDocument(title, body, asOf), headline: t.whereItStands };
}

/**
 * GP2: "Latest from Basecamp", the last 5 items of the contract's feed (govBcFeed's cache), every field through esc.
 * No section when the feed could not be read at all, or the contract has no ticket; a stale copy says so.
 */
export function basecampSection(f: BcFeed | null | undefined): string {
  if (!f || f.noTicket || f.unavailable) return '';
  const rows = f.items.slice(0, 5).map((i) => `<div class="msg"><div class="who">${esc(i.who)} · ${esc(centralStamp(new Date(i.at)))}${i.kind === 'completed' ? ' · completed a to-do' : ''}</div>${esc(i.text)}</div>`).join('');
  const stale = f.stale ? `<p class="who">Basecamp could not be reached just now; this is the copy read ${esc(f.staleSince ? centralStamp(new Date(f.staleSince)) : 'earlier')} (Central).</p>` : '';
  return `<h2>Latest from Basecamp</h2>${stale}${rows || '<p>Nothing on the Basecamp to-do in the last 14 days.</p>'}`;
}

function govPage(s: Extract<BriefSubject, { type: 'gov' }>, asOf: string): { title: string; html: string; headline: string } {
  const b = s.brief;
  const title = `Gov contract: ${b.title}`;
  const r = b.readiness;
  const ready = r ? `<h2>Proposal readiness: ${r.pct}%</h2><div class="bar"><i style="width:${Math.max(0, Math.min(100, r.pct))}%"></i></div><p>${r.passing} of ${r.total} checks passing.</p>` : '';
  const st = b.stories;
  const body = `<h1>${esc(title)}</h1><p class="sub">${esc([b.agency, b.interns.length ? `interns: ${b.interns.join(', ')}` : 'no intern assigned yet'].filter(Boolean).join(' · '))}</p>
<div class="now"><b>${esc(b.stageLabel)}.</b> Waiting on: ${esc(b.waitingOn)}</div>
<div class="kpis">${kpi('Days left', b.daysLeft == null ? 'unknown' : String(b.daysLeft))}${kpi('Due', b.closeDate || 'unknown')}${r ? kpi('Readiness', r.pct + '%') : ''}${st ? kpi('Stories verified', `${st.verified} of ${st.total}`) : ''}${kpi('Open needs', b.needs ? String(b.needs.length) : 'unknown')}</div>
${ready}<h2>Next steps</h2>${list(b.nextSteps)}
<h2>Open needs</h2>${b.needs == null ? '<p>Could not be read just now.</p>' : list(b.needs.map((n) => n.ask))}
${basecampSection(s.basecamp)}<h2>Scope</h2><p>This list is ONLY for this contract; anything else gets its own ticket.</p>`;
  return { title, html: briefDocument(title, body, asOf), headline: `${b.stageLabel}. Waiting on ${b.waitingOn}.` };
}

/** The page and its one-line headline. */
export function briefPage(s: BriefSubject, now: Date): BriefRender {
  if (s.type === 'marketplace' || s.type === 'package') return s.render(now);
  const asOf = centralStamp(now);
  return s.type === 'request' ? requestPage(s, asOf) : govPage(s, asOf);
}

/** The ticket comment: what it is, who posted it, the headline, then the attachments (PDF to read, HTML to open). */
export function briefComment(opts: { first: boolean; by: string; headline: string; asOf: string; sgids: readonly string[]; pdfFailed: boolean }): string {
  const lead = opts.first ? '<strong>📋 Brief</strong>: where this stands now' : `<strong>📋 Updated Brief</strong>, posted by ${esc(opts.by)}`;
  return `<div>${lead} (${esc(opts.asOf)} Central).</div><div>${esc(opts.headline)}</div>`
    + (opts.pdfFailed ? '<div><em>The PDF did not render this time; the HTML below is the full Brief.</em></div>' : '')
    + opts.sgids.map((sgid) => `<bc-attachment sgid="${esc(sgid)}"></bc-attachment>`).join('');
}
