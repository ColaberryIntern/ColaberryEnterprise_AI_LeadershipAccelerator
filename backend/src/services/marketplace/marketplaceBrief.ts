/**
 * marketplaceBrief - the one-page Brief for a marketplace opportunity (Marketplace Intake MK2.2, CC-20261206-ab28).
 * Ali decides from this page, and the SAME HTML is what MK2.3 posts to the opportunity's Basecamp list, so it reuses the
 * board's Brief shell (boardBriefHtml: same CSS, same footer, same escaping) and plugs in as a BriefSubject.
 *
 *   marketplaceBriefPage(data, now)   PURE. {title, html, headline}. Every value from the job is escaped; no scripts.
 *   loadMarketplaceBrief(id, deps)    the data (opportunity, matched services with pricing, confirmed case studies, the
 *                                     status timeline) or null for an unknown id; deps injected so tests need no DB.
 *   marketplaceBriefSubject(data)     the BriefSubject the Basecamp poster (boardBriefTicket) renders.
 *
 * Sections (spec section 6): job summary + link, score breakdown, matched services with price range and typical weeks
 * (or "not priced yet"), confirmed case studies, a 3-bullet suggested approach built from the matched services (no LLM),
 * risks, and the status timeline in Central time. A section with nothing in it says "None", never disappears.
 * Job text past its 24-hour window (MK1.4) is already masked by the repo; the page says so instead of showing it.
 */
import { briefDocument, centralStamp, esc, kpi, list, type BriefRender, type BriefSubject } from '../board/boardBriefHtml';
import type { Opportunity } from './opportunityRepo';
import { purgedTitle } from './retentionPolicy';
import { publicReason } from './scoreReasonPublic';

export const EXCERPT_CHARS = 1_200;
const FACTOR_LABEL: Readonly<Record<string, string>> = {
  service_fit: 'Service fit', budget: 'Budget', client_quality: 'Client quality', proof_ready: 'Proof ready', speed_competition: 'Speed and competition',
};
const BAND_LABEL: Readonly<Record<string, string>> = { go: 'Go', look: 'Look', pass: 'Pass' };
const STATUS_LABEL: Readonly<Record<string, string>> = { new: 'Stored', scored: 'Scored', rejected: 'Auto-rejected', opened: 'Opened',
  drafting: 'Drafting', draft_ready: 'Draft ready', submitted: 'Submitted', interview: 'Interview', won: 'Won', lost: 'Lost',
  expired: 'Expired', building: 'Building', delivered: 'Delivered' };

export interface BriefService {
  id: string; name: string; description: string | null; priceMin: number | null; priceMax: number | null;
  priceUnit: string | null; typicalWeeks: number | null; demoUrl: string | null; deposit?: number | null;
}
export interface BriefCaseStudy { id: string; title: string; url: string }
export interface BriefEvent { fromStatus: string | null; toStatus: string; actor: string; at: Date; note: string | null }
export interface MarketplaceBriefData { opportunity: Opportunity; services: BriefService[]; caseStudies: BriefCaseStudy[]; events: BriefEvent[] }

/** An http(s) link, escaped for an href; anything else (javascript:, data:, junk) gives null and the link is left out. */
export function safeHref(u: string | null | undefined): string | null {
  try { const x = new URL(String(u ?? '')); return x.protocol === 'https:' || x.protocol === 'http:' ? esc(x.href) : null; } catch { return null; }
}

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const PER: Readonly<Record<string, string>> = { project: 'per project', month: 'per month', hour: 'per hour', person: 'per person' };

/**
 * "$5,000 to $12,000 per project", "from $5,000", "$888 per month after $7,777 down", or "not priced yet".
 *
 * The deposit is appended rather than given its own sentence because every caller renders this one string, so a
 * separate field would have to be remembered in each of them - and the one that forgot would quote a recurring
 * price with a five-figure charge missing. A deposit with no recurring price still reads correctly on its own.
 */
export function priceRange(s: Pick<BriefService, 'priceMin' | 'priceMax' | 'priceUnit' | 'deposit'>): string {
  const per = s.priceUnit ? ` ${PER[s.priceUnit] ?? `per ${s.priceUnit}`}` : '';
  const down = s.deposit != null ? ` after ${usd(s.deposit)} down` : '';
  if (s.priceMin != null && s.priceMax != null) return (s.priceMin === s.priceMax ? `${usd(s.priceMin)}${per}` : `${usd(s.priceMin)} to ${usd(s.priceMax)}${per}`) + down;
  if (s.priceMin != null) return `from ${usd(s.priceMin)}${per}${down}`;
  if (s.priceMax != null) return `up to ${usd(s.priceMax)}${per}${down}`;
  return s.deposit != null ? `${usd(s.deposit)} down, nothing recurring` : 'not priced yet';
}

export function budgetText(o: Pick<Opportunity, 'budgetType' | 'budgetMin' | 'budgetMax'>): string {
  const lo = o.budgetMin, hi = o.budgetMax;
  if (lo == null && hi == null) return 'not stated';
  const range = lo != null && hi != null && lo !== hi ? `${usd(lo)} to ${usd(hi)}` : usd((hi ?? lo) as number);
  return o.budgetType === 'hourly' ? `${range}/hr` : o.budgetType === 'fixed' ? `${range} fixed` : range;
}

/** First sentence (at most 200 characters) of a service description. */
const firstSentence = (d: string | null): string => {
  const t = String(d ?? '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{1,200}?[.!?])(\s|$)/);
  return (m ? m[1] : t.slice(0, 200)).trim();
};

/** Exactly three bullets when anything matched, from the matched services and proof. Deterministic; no model. */
export function suggestedApproach(services: readonly BriefService[], caseStudies: readonly BriefCaseStudy[]): string[] {
  if (!services.length) return [];
  const out = services.slice(0, 3).map((s) => (firstSentence(s.description) ? `Lead with ${s.name}: ${firstSentence(s.description)}` : `Lead with ${s.name}.`));
  if (out.length < 3) out.push(caseStudies.length ? `Show proof: ${caseStudies[0].title}.` : 'No confirmed case study yet: describe a comparable build plainly, without naming a client.');
  const weeks = services.find((s) => s.typicalWeeks != null)?.typicalWeeks;
  if (out.length < 3) out.push(weeks != null ? `Offer a fixed first milestone, with delivery in about ${weeks} weeks.` : 'Offer a small fixed first milestone so the client can start with low risk.');
  return out.slice(0, 3);
}

/** figures=false (the Basecamp copy) states the same risks without repeating the marketplace's numbers. */
export function risks(o: Opportunity, figures = true): string[] {
  const out: string[] = [];
  if (o.budgetMin == null && o.budgetMax == null) out.push('Budget not stated.');
  const c = o.client;
  if (!c) out.push('No client information.');
  else {
    if (c.payment_verified !== true) out.push('Payment method not verified.');
    if (typeof c.hire_rate === 'number' && c.hire_rate < 50) out.push(figures ? `Client hires on ${c.hire_rate}% of jobs.` : 'Client rarely hires.');
    if (typeof c.total_spent === 'number' && c.total_spent < 1_000) out.push('Client has spent under $1,000 on the platform.');
  }
  if (typeof o.proposalsCount === 'number' && o.proposalsCount >= 20) out.push(figures ? `${o.proposalsCount} proposals already.` : 'Many proposals already.');
  if (o.contentExpired) out.push('The job text was deleted after 24 hours. Paste it again to see it.');
  return out;
}

/** ours: the Basecamp copy, so the job's figures become our bands (scoreReasonPublic). */
function breakdownTable(b: unknown, ours: boolean): string {
  const rows = Array.isArray(b) ? (b as Array<{ factor?: unknown; points?: unknown; max?: unknown; reason?: unknown }>) : [];
  if (!rows.length) return '<p>Not scored yet.</p>';
  return `<table style="border-collapse:collapse;width:100%"><tr><th align="left">Factor</th><th align="left">Points</th><th align="left">Why</th></tr>${rows.map((r) =>
    `<tr><td>${esc(FACTOR_LABEL[String(r.factor)] ?? r.factor)}</td><td>${esc(r.points)} of ${esc(r.max)}</td><td>${esc(ours ? publicReason(r.factor, r.reason) : r.reason)}</td></tr>`).join('')}</table>`;
}

function servicesBlock(services: readonly BriefService[]): string {
  if (!services.length) return '<p>None. No service in the catalog matched this job.</p>';
  return `<ul>${services.map((s) => `<li><b>${esc(s.name)}</b>: ${esc(priceRange(s))}${s.typicalWeeks != null ? `, about ${esc(s.typicalWeeks)} weeks` : ''}${
    safeHref(s.demoUrl) ? ` · <a href="${safeHref(s.demoUrl)}">demo</a>` : ''}</li>`).join('')}</ul>`;
}

function jobBlock(o: Opportunity): string {
  if (o.contentExpired) return '<p>The job text was deleted 24 hours after it arrived (Upwork terms). Our score and notes stay. Paste the job again to see it.</p>';
  const d = String(o.description ?? '').trim();
  const text = d ? (d.length > EXCERPT_CHARS ? `${d.slice(0, EXCERPT_CHARS)}…` : d) : 'No description was pasted.';
  const href = safeHref(o.url);
  const link = href ? `<p><a href="${href}">Read the full job${d.length > EXCERPT_CHARS ? ' (excerpt above)' : ''}</a></p>` : '';
  const skills = o.skills.length ? `<p class="who">Skills: ${esc(o.skills.join(', '))}</p>` : '';
  return `<p style="white-space:pre-wrap">${esc(text)}</p>${skills}${link}`;
}

function timeline(o: Opportunity, events: readonly BriefEvent[]): string[] {
  const lines = [`${centralStamp(o.createdAt)}: stored${o.pulledBy ? ` by ${o.pulledBy}` : ''}`];
  for (const e of events) lines.push(`${centralStamp(e.at)}: ${STATUS_LABEL[e.toStatus] ?? e.toStatus} (${e.actor})${e.note ? `, ${e.note}` : ''}`);
  return lines;
}

/**
 * 'board' is the page SYNAPSE shows (job text while it is inside its 24 hours). 'basecamp' is the copy posted to the
 * opportunity's list, which outlives 24 hours, so it carries ONLY our data (Ali, 2026-12-06: keep the job id, link,
 * score, our reasoning and our notes): no job title, description, skills, budget, proposal count or client figures.
 */
export type BriefAudience = 'board' | 'basecamp';

function linkOnlyBlock(o: Opportunity): string {
  const href = safeHref(o.url);
  return `<p>The job text stays on the marketplace: we keep only the link, the score and our notes (Upwork terms).</p>${href ? `<p><a href="${href}">Open the job</a></p>` : ''}`;
}

export function marketplaceBriefPage(data: MarketplaceBriefData, now: Date, audience: BriefAudience = 'board'): BriefRender {
  const o = data.opportunity;
  const ours = audience === 'basecamp';
  const title = ours ? purgedTitle(o.source, o.sourceJobId) : `${o.source === 'upwork' ? 'Upwork' : 'Marketplace'} job: ${o.title}`;
  const verdict = o.score == null ? 'Not scored yet' : `${BAND_LABEL[o.band ?? ''] ?? 'Unbanded'} at ${o.score}/100`;
  const headline = `${verdict}. Status: ${STATUS_LABEL[o.status] ?? o.status}.`;
  const sub = ours ? [`job ${o.sourceJobId}`] : [`budget ${budgetText(o)}`, o.postedAt && `posted ${centralStamp(o.postedAt)}`, `job ${o.sourceJobId}`];
  const marketKpis = ours ? '' : `${kpi('Budget', budgetText(o))}${kpi('Proposals', o.proposalsCount == null ? 'unknown' : String(o.proposalsCount))}`;
  const body = `<h1>${esc(title)}</h1><p class="sub">${esc(sub.filter(Boolean).join(' · '))}</p>
<div class="now"><b>${esc(verdict)}.</b> ${esc(o.status === 'rejected' ? 'Auto-rejected by the budget floor; an approver may still open it.' : `Status: ${STATUS_LABEL[o.status] ?? o.status}.`)} The system never submits: Ali submits on the marketplace.</div>
<div class="kpis">${kpi('Score', o.score == null ? 'not scored' : `${o.score}/100`)}${marketKpis}${kpi('Services matched', String(data.services.length))}${kpi('Proof', String(data.caseStudies.length))}</div>
<h2>The job</h2>${ours ? linkOnlyBlock(o) : jobBlock(o)}
<h2>Why this score</h2>${breakdownTable(o.scoreBreakdown, ours)}
<h2>Matched services</h2>${servicesBlock(data.services)}
<h2>Confirmed case studies</h2>${data.caseStudies.length ? `<ul>${data.caseStudies.map((c) => (safeHref(c.url) ? `<li><a href="${safeHref(c.url)}">${esc(c.title)}</a></li>` : `<li>${esc(c.title)}</li>`)).join('')}</ul>` : '<p>None.</p>'}
<h2>Suggested approach</h2>${list(suggestedApproach(data.services, data.caseStudies))}
<h2>Risks</h2>${list(risks(o, !ours).filter((r) => !(ours && r.startsWith('The job text was deleted'))))}
<h2>Timeline (Central)</h2>${list(timeline(o, data.events))}`;
  return { title, html: briefDocument(title, body, centralStamp(now)), headline };
}

/** The Basecamp poster's subject: always the 'basecamp' copy (our data only). */
export function marketplaceBriefSubject(data: MarketplaceBriefData): BriefSubject {
  return { type: 'marketplace', render: (now: Date) => marketplaceBriefPage(data, now, 'basecamp') };
}

export interface BriefLoadDeps {
  opportunity(id: string): Promise<Opportunity | null>;
  services(ids: string[]): Promise<BriefService[]>;
  caseStudies(ids: string[]): Promise<BriefCaseStudy[]>;
  events(id: string): Promise<BriefEvent[]>;
}

/** The Brief's data, or null for an unknown id. Services and case studies keep the scorer's order. */
export async function loadMarketplaceBrief(id: string, deps: BriefLoadDeps): Promise<MarketplaceBriefData | null> {
  const opportunity = await deps.opportunity(id);
  if (!opportunity) return null;
  const [services, caseStudies, events] = await Promise.all([
    opportunity.matchedServiceIds.length ? deps.services(opportunity.matchedServiceIds) : Promise.resolve([]),
    opportunity.matchedCaseStudyIds.length ? deps.caseStudies(opportunity.matchedCaseStudyIds) : Promise.resolve([]),
    deps.events(id),
  ]);
  const order = <T extends { id: string }>(rows: T[], ids: string[]) => ids.map((x) => rows.find((r) => r.id === x)).filter((r): r is T => Boolean(r));
  return { opportunity, services: order(services, opportunity.matchedServiceIds), caseStudies: order(caseStudies, opportunity.matchedCaseStudyIds), events };
}
