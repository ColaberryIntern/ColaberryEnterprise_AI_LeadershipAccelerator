/**
 * govResultSummaryPdf (GV3.4): the second PDF a lost / pass result attaches, so the house close gate (two distinct visual
 * PDFs) closes the contract ticket. It is built from the event alone (title, result, reason, when), so it renders even for a
 * contract passed before anything was submitted, when there is no receipt and no package summary to attach.
 * Printed with the backend image's Playwright chromium (boardBriefPdf: 30 s bound, browser always closed).
 *
 * Failure: a print error throws; the runner turns it into a BriefRenderError and leaves the event retryable (nothing posted).
 */
export interface ResultSummaryInput { projectId: string; contractTitle: string; result: 'lost' | 'pass'; reason: string; at: string }

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function centralDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'an unknown date';
  return `${d.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;
}

/** Pure. One page: the takeaway first, a result band, then the reason and when it was recorded. */
export function resultSummaryHtml(i: ResultSummaryInput): string {
  const lost = i.result === 'lost';
  const word = lost ? 'Not awarded' : 'Passed';
  const takeaway = lost ? `"${i.contractTitle}" was not awarded to us.` : `We passed on "${i.contractTitle}".`;
  const band = lost ? '#9b2c2c' : '#4a5568';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Result: ${esc(i.contractTitle)}</title><style>
body{font-family:'Segoe UI',Arial,sans-serif;color:#1a202c;margin:48px;}
.k{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#4a5568;margin:0 0 8px}
h1{font-size:26px;margin:0 0 24px;line-height:1.3}
.band{display:inline-block;padding:10px 18px;border-radius:6px;color:#fff;font-weight:700;font-size:18px;background:${band}}
table{margin-top:28px;border-collapse:collapse;width:100%}td{padding:12px 0;border-top:1px solid #e2e8f0;vertical-align:top;font-size:15px}
td.l{width:170px;color:#4a5568}
.f{margin-top:40px;font-size:12px;color:#718096}
</style></head><body>
<p class="k">Gov contract result</p>
<h1>${esc(takeaway)}</h1>
<span class="band">${word}</span>
<table>
<tr><td class="l">Contract</td><td>${esc(i.contractTitle)}</td></tr>
<tr><td class="l">Result</td><td>${word}</td></tr>
<tr><td class="l">Reason</td><td>${esc(i.reason)}</td></tr>
<tr><td class="l">Recorded</td><td>${esc(centralDate(i.at))}</td></tr>
</table>
<p class="f">Closes the contract ticket together with the final Brief. Project ${esc(i.projectId)}.</p>
</body></html>`;
}

export async function renderResultSummaryPdf(i: ResultSummaryInput): Promise<Buffer> {
  const { renderBriefPdf } = await import('../board/boardBriefPdf');
  return renderBriefPdf(resultSummaryHtml(i));
}
