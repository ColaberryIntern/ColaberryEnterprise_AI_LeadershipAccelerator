/**
 * AF11.17 evidence, 2026-12-01: the tool pipeline now runs HALF way, and stops at the build step.
 *
 *   ARTIFACT_CHROMIUM=<chrome> node scripts/artifacts/buildAf1117Evidence.js
 *
 * ## Why this is an update to AF11.17 and not a new ticket
 *
 * AF11.17 already owns "the first tool to go all the way through the pipeline". A new ticket for
 * "nobody is assigned to build approved tools" would be the same ticket with a different name, and
 * this repo has withdrawn a ticket before for exactly that. So this is the evidence that ticket
 * should carry, not a second ticket.
 *
 * ## What is NEW since the ticket was written
 *
 * AF11.17 says "All eight pipeline tables hold zero rows." That is no longer true, and the way it
 * stopped being true is the point: the FILING half now works end to end and the BUILD half has
 * still never run once. Two builders are now waiting behind the same step, one of whom asked
 * about it in writing today.
 *
 * Output: docs/artifacts/AF1117-EVIDENCE-2026-12-01 (gitignored; this repo is public).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const { TOKENS, SEV, esc, baseCss } = require('./artifactTheme');

const C = TOKENS;
const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'AF1117-EVIDENCE-2026-12-01');
const SLUG = 'AF1117_PIPELINE_STOPS_AT_BUILD';

/** Measured in production 2026-12-01. Order is the order a request travels. */
const STAGES = [
  ['File the request', 'tool_request_details', 5, true],
  ['Check for a duplicate', 'tool_duplicate_checks', 5, true],
  ['Decide it', 'tool_request_decisions', 2, true],
  ['Build it', 'tool_request_build_events', 0, false],
  ['Package the handoff', 'tool_request_packages', 0, false],
  ['Authorize the build', 'build_authorizations', 0, false],
  ['Confirm the capability', 'capability_confirmations', 0, false],
  ['Grant it to the agent', 'tool_grants', 0, false],
];

const WAITING = [
  ['Kalkidan Bezabeh', 'admissions', 'visitor page events, read only', '11:58'],
  ['Quincy Nkwain Ninying', 'platform', 'curriculum health snapshots, read only', '22:34'],
];

const PAGE_CSS = `
  body { font-size: 10pt; }
  h1 { font-size: 17pt; margin-bottom: 2px; }
  h2 { font-size: 10.5pt; margin: 10px 0 3px; border-bottom-width: 1.5px; padding-bottom: 3px; }
  .rule { margin: 7px 0 11px; height: 3px; }
  .takeaway { padding: 8px 12px; margin-bottom: 9px; }
  .takeaway .headline { font-size: 12pt; }
  .takeaway .label { font-size: 8.6pt; }
  .foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8pt; color: ${C.MUTED};
          border-top: 1px solid ${C.BORDER}; padding-top: 4px; }
  table.t { width: 100%; border-collapse: collapse; margin: 3px 0 0; }
  table.t th { font-size: 8.3pt; padding: 4px 8px; }
  table.t td { font-size: 8.6pt; padding: 3px 7px; border-bottom: 1px solid ${C.BORDER};
               vertical-align: top; line-height: 1.32; }
  .mono { font-family: Consolas, monospace; font-size: 8.5pt; }
  .chip { font-size: 8.1pt; padding: 2px 8px; border-radius: 3px; color: #fff; font-weight: 700; }
  .tiny { font-size: 8.2pt; color: ${C.MUTED}; line-height: 1.38; margin-top: 10px; }
  .tiny b { color: ${C.CHERRY_DEEP}; }
  .two { display: flex; gap: 14px; }
  .two > * { flex: 1; min-width: 0; }
  .note { padding: 8px 11px; margin: 9px 0 0; font-size: 8.7pt; overflow-wrap: anywhere; }
`;

function buildVisual() {
  const rows = STAGES.map(([label, table, n, ran]) => `
    <tr${ran ? '' : ` style="background:${C.CHERRY_BG}"`}>
      <td style="width:22px">${ran
        ? `<span class="chip" style="background:${SEV.ok}">ran</span>`
        : `<span class="chip" style="background:${SEV.bad}">never</span>`}</td>
      <td style="font-weight:700;width:30%">${esc(label)}</td>
      <td class="mono">${esc(table)}</td>
      <td style="width:62px;text-align:right;font-weight:700">${n}</td>
    </tr>`).join('');

  const waiting = WAITING.map(([who, domain, what, when]) => `
    <tr><td style="font-weight:700">${esc(who)}<br>
        <span class="mono" style="font-weight:400;color:${C.MUTED}">${esc(domain)}</span></td>
      <td style="color:${C.MUTED}">${esc(what)}<br>approved ${esc(when)}</td></tr>`).join('');

  // A bar chart of "3 ran, 5 never" was cut here: it restated the table beside it, and the page
  // measured two pages with it in. The limit is the deliverable, so the weaker element goes.
  const body = `
  <h1>The tool pipeline now runs half way, and stops at the build step</h1>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">What changed since this ticket was written</div>
    <div class="headline">This ticket says all eight pipeline tables hold zero rows. That is no
      longer true, and how it stopped being true is the point: filing works end to end, and the
      build half has still never run once.</div>
  </div>

  <div class="two">
    <div>
      <h2>Every stage, measured in production</h2>
      <table class="t">
        <thead><tr><th></th><th>Stage</th><th>Table</th><th style="text-align:right">Rows</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div style="max-width:300px">
      <h2>Who is waiting on it right now</h2>
      <table class="t"><tbody>${waiting}</tbody></table>
      <div class="note warn">
        Both approved by you TODAY as <span class="mono">approve_to_build</span>, neither with a
        build behind it. Kalkidan asked in writing the same evening: her agent shows 0 tools and is
        disabled, and she wants to know who builds it and when.
      </div>
    </div>
  </div>

  <div class="two">
    <div class="note good">
      <b>The design is not the problem, and this is worth saying plainly.</b> Approval deliberately
      grants nothing (AF11.3) and triggers no build (AF4.2 criterion 4), both pinned by tests. A
      console that granted a tool and raised autonomy in one action would mean nobody separately
      decided the second thing. The stall is a missing person, not a missing feature.
    </div>
    <div class="note">
      <b>The answer is already on this ticket, in your words:</b> "You'll probably give me the
      request that has me have to go build it out, and then I'll tell you, hey, go test it." Two
      requests are now sitting at exactly that handoff.
    </div>
  </div>

  <div class="tiny">
    <b>The grant mechanism itself is built and admin-only</b>
    (<span class="mono">POST /api/admin/agent-tool-grants</span>), so nothing new has to be written
    to finish one of these. What is missing is the build and a date for it.
  </div>
  <div class="foot">AF11.17 &middot; evidence measured 2026-12-01 &middot; session CC-20261201-h8m2
    &middot; every figure counted in production, none estimated</div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>AF11.17 evidence</title>
<style>${baseCss()}${PAGE_CSS}</style></head><body>${body}</body></html>`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${SLUG}.pdf`);
  const { pages } = await renderPdf({
    html: buildVisual(), outPath: file, landscape: true, maxPages: 1, margin: '9mm',
  });
  const size = fs.statSync(file).size;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  console.log(`${SLUG}.pdf  ${pages} page  ${size} bytes  sha=${sha.slice(0, 12)}`);
  console.log(file);
}

if (require.main === module) main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
module.exports = { buildVisual, STAGES, WAITING };
