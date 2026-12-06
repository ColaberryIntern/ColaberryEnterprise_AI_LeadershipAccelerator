/**
 * marketplaceScoreCard - the one-page score visual posted on an opportunity's "Brief and score" to-do (MK2.3,
 * CC-20261206-ab28). Together with the Brief PDF it is the second distinct visual PDF the two-PDF close gate
 * (basecampTickets.closeTicket) requires before to-do 1 can be completed. PURE. Our data only (no job text): the score,
 * the band, and one bar per factor with our reason.
 */
import { briefDocument, centralStamp, esc } from '../board/boardBriefHtml';
import type { Opportunity } from './opportunityRepo';
import { purgedTitle } from './retentionPolicy';
import { publicReason } from './scoreReasonPublic';

const LABEL: Readonly<Record<string, string>> = {
  service_fit: 'Service fit', budget: 'Budget', client_quality: 'Client quality', proof_ready: 'Proof ready', speed_competition: 'Speed and competition',
};
const BAND: Readonly<Record<string, { name: string; color: string }>> = {
  go: { name: 'Go', color: '#2e7d4f' }, look: { name: 'Look', color: '#b7791f' }, pass: { name: 'Pass', color: '#7a8796' },
};

export function scoreCardPage(o: Pick<Opportunity, 'source' | 'sourceJobId' | 'score' | 'band' | 'scoreBreakdown'>, now: Date): { title: string; html: string } {
  const title = `Score card: ${purgedTitle(o.source, o.sourceJobId)}`;
  const band = BAND[o.band ?? ''] ?? { name: 'Not scored', color: '#7a8796' };
  const rows = Array.isArray(o.scoreBreakdown) ? (o.scoreBreakdown as Array<{ factor?: unknown; points?: unknown; max?: unknown; reason?: unknown }>) : [];
  const bars = rows.map((r) => {
    const max = Number(r.max) || 0; const pts = Number(r.points) || 0;
    const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((pts / max) * 100))) : 0;
    return `<div style="margin:10px 0"><div><b>${esc(LABEL[String(r.factor)] ?? r.factor)}</b> · ${esc(pts)} of ${esc(max)}</div>
<div class="bar" style="height:14px"><i style="width:${pct}%;background:${band.color}"></i></div><div class="who">${esc(publicReason(r.factor, r.reason))}</div></div>`;
  }).join('');
  const body = `<h1>${esc(title)}</h1>
<div class="kpis"><div class="kpi" style="border-color:${band.color}"><b style="font-size:34px;color:${band.color}">${o.score == null ? '–' : esc(o.score)}</b><span>out of 100</span></div>
<div class="kpi"><b style="color:${band.color}">${esc(band.name)}</b><span>go at 70, look at 50</span></div></div>
<h2>Where the points came from</h2>${bars || '<p>Not scored yet.</p>'}
<p class="who">The system scores and drafts; a person decides and submits on the marketplace.</p>`;
  return { title, html: briefDocument(title, body, centralStamp(now)) };
}
