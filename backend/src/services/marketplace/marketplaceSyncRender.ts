/**
 * marketplaceSyncRender - what the MK3.1 status sync writes to Basecamp (CC-20261206-ab28). Pure.
 *
 *   noteHtml        the comment: the step's sentence, who and when (Central). No job text: Basecamp outlives the 24-hour
 *                   rule on marketplace text (Ali, 2026-12-06), so only our data (job id, status, person, our note).
 *   statusCardPage  PDF 1 on a to-do the sync closes: this transition on this to-do
 *   timelinePage    PDF 2: every status change up to this one
 *
 * Both PDFs are named for the to-do step AND the transition, so no PDF repeats on a to-do or across the list (the
 * two-PDF close gate's rules 2 and 3).
 */
import { esc, centralStamp } from '../board/boardBriefHtml';
export interface SyncLabel { platform: string; jobId: string }

/** One row of marketplace_opportunity_events (the sync's input). */
export interface Transition { id: string; from: string; to: string; actor: string; note: string | null; at: string }

const STEP_NAME: Record<number, string> = { 1: 'Brief and score', 2: 'Draft proposal', 3: 'Review and submit', 4: 'Outcome' };
const safe = (s: string) => s.replace(/[^A-Za-z0-9~-]/g, '');
const when = (iso: string) => centralStamp(new Date(iso));

/** The Basecamp comment for one effect. */
export function noteHtml(t: Transition, l: SyncLabel, sentence: string): string {
  return `<div><strong>Status: ${esc(t.to)}</strong> · ${esc(l.platform)} job ${esc(l.jobId)} · ${esc(when(t.at))} Central</div>`
    + `<div>${esc(sentence)}</div><div>Updated by SYNAPSE from the status a person set. The system never submits anything.</div>`;
}

const PAGE = (title: string, body: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:letter landscape;margin:0.4in}body{font-family:Segoe UI,Arial,sans-serif;color:#1a2b3c;margin:0}h1{font-size:20px;margin:0 0 6px}
.sub{color:#5a6b7c;font-size:12.5px;margin-bottom:12px}.big{font-size:28px;font-weight:800;color:#1f4e79}
td,th{border:1px solid #d6dde4;padding:5px 9px;font-size:12.5px;text-align:left}table{border-collapse:collapse;width:100%}
tr.now td{background:#e8f4ec;font-weight:700}</style></head><body>${body}</body></html>`;

const fileBase = (t: Transition, step: number, l: SyncLabel) => `${safe(t.to)}-step${step}-${safe(l.jobId)}-${safe(t.id).slice(0, 8)}`;

export function statusCardPage(t: Transition, step: number, l: SyncLabel, now: Date): { name: string; html: string } {
  const title = `${l.platform} job ${l.jobId}: ${t.to}`;
  return { name: `${fileBase(t, step, l)}-status.pdf`, html: PAGE(title, `<h1>${esc(title)}</h1>
<div class="sub">To-do: ${esc(STEP_NAME[step] ?? `step ${step}`)} · closed by the status sync ${esc(centralStamp(now))} Central</div>
<div class="big">${esc(t.from)} → ${esc(t.to)}</div>
<p>Set by <b>${esc(t.actor)}</b> on ${esc(when(t.at))} Central. A person sets every outcome; the system never submits a proposal.</p>`) };
}

export function timelinePage(all: Transition[], upTo: Transition, step: number, l: SyncLabel, now: Date): { name: string; html: string } {
  const title = `${l.platform} job ${l.jobId}: status timeline`;
  const end = all.findIndex((x) => x.id === upTo.id);
  const rows = (end >= 0 ? all.slice(0, end + 1) : all).map((x) =>
    `<tr${x.id === upTo.id ? ' class="now"' : ''}><td>${esc(when(x.at))}</td><td>${esc(x.from)} → ${esc(x.to)}</td><td>${esc(x.actor)}</td></tr>`).join('');
  return { name: `${fileBase(upTo, step, l)}-timeline.pdf`, html: PAGE(title, `<h1>${esc(title)}</h1>
<div class="sub">For the ${esc(STEP_NAME[step] ?? `step ${step}`)} to-do · as of ${esc(centralStamp(now))} Central</div>
<table><tr><th>When (Central)</th><th>Change</th><th>By</th></tr>${rows}</table>`) };
}
