/**
 * The AF9.8 pre-handoff audit, as two PDFs: a one-page decision sheet and the full check register.
 *
 *   ARTIFACT_CHROMIUM=<chrome> node scripts/artifacts/buildAf98Audit.js
 *
 * Two documents because they answer different questions. The one-pager answers "is it safe to
 * email them", which is the decision Ali actually has. The register answers "what was checked",
 * which is the thing that makes the one-pager believable and which nobody reads until they doubt
 * it. Splitting them keeps the first readable.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const { TOKENS, SEV, esc, baseCss } = require('./artifactTheme');
const D = require('./tickets/af98AuditData');

const C = TOKENS;
const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'AF98-AUDIT-2026-12-02');

const TONE = {
  PASS: SEV.ok, FIXED: C.CHERRY_DEEP, OPEN: SEV.bad, 'NOT-OURS': C.MUTED,
};

const CSS = `
  body { font-size: 10pt; }
  h1 { font-size: 17pt; margin-bottom: 2px; }
  h2 { font-size: 10.5pt; margin: 11px 0 3px; border-bottom-width: 1.5px; padding-bottom: 3px; }
  .rule { margin: 7px 0 10px; height: 3px; }
  .takeaway { padding: 9px 13px; margin-bottom: 10px; }
  .takeaway .headline { font-size: 12.5pt; }
  .takeaway .label { font-size: 8.6pt; }
  .foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 7.6pt; color: ${C.MUTED};
          border-top: 1px solid ${C.BORDER}; padding-top: 3px; }
  table.t { width: 100%; border-collapse: collapse; margin: 3px 0 0; }
  table.t th { font-size: 8pt; padding: 3px 6px; }
  table.t td { font-size: 8.3pt; padding: 3px 6px; border-bottom: 1px solid ${C.BORDER};
               vertical-align: top; line-height: 1.28; }
  .mono { font-family: Consolas, monospace; font-size: 8pt; }
  .chip { font-size: 7.6pt; padding: 2px 7px; border-radius: 3px; color: #fff; font-weight: 700;
          white-space: nowrap; }
  .tiny { font-size: 8.1pt; color: ${C.MUTED}; line-height: 1.38; margin-top: 9px; }
  .tiny b { color: ${C.CHERRY_DEEP}; }
  .two { display: flex; gap: 13px; }
  .two > * { flex: 1; min-width: 0; }
  .note { padding: 8px 11px; margin: 8px 0 0; font-size: 8.6pt; overflow-wrap: anywhere; }
  .cards { gap: 8px; margin: 8px 0 10px; }
  .card { padding: 7px 10px; }
  .card .n { font-size: 18pt; }
  .card .k { font-size: 7.6pt; }
`;

const shell = (title, body) => `<!doctype html><html><head><meta charset="utf-8">
<title>${esc(title)}</title><style>${baseCss()}${CSS}</style></head><body>${body}</body></html>`;

const chip = (v) => `<span class="chip" style="background:${TONE[v]}">${esc(v)}</span>`;

/* ----------------------------------------------- page 1: the decision */

function buildOnePager() {
  const fixes = D.FIXES.map(([what, why, how]) => `
    <tr><td style="font-weight:700;width:27%">${esc(what)}</td>
      <td style="color:${C.MUTED};width:38%">${esc(why)}</td>
      <td>${esc(how)}</td></tr>`).join('');

  const open = D.CHECKS.filter(([, , v]) => v === 'OPEN').map(([area, check, , note]) => `
    <tr><td class="mono" style="width:74px">${esc(area)}</td>
      <td style="font-weight:700;width:30%">${esc(check)}</td>
      <td style="color:${C.MUTED}">${esc(note)}</td></tr>`).join('');

  const body = `
  <h1>Is their setup safe to hand over? Yes, with one thing the email must say</h1>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">The answer</div>
    <div class="headline">${D.CHECKS.length} checks against production, built by diffing the two
      new builders against the seven established ones. ${D.COUNTS.FIXED} real gaps found and fixed.
      The setup is now at parity. What is NOT fixable from here is the repository: neither can have
      a single story verified until she connects one, and nothing in the product tells her to.</div>
  </div>

  <h2>The four problems behind those ${D.COUNTS.FIXED} fixed checks</h2>
  <div class="tiny" style="margin:0 0 3px">Four root causes, not four checks: one missing
    acceptance set accounts for six of the thirteen on its own.</div>
  <table class="t">
    <thead><tr><th>What was wrong</th><th>Why it happened</th><th>What was done</th></tr></thead>
    <tbody>${fixes}</tbody>
  </table>

  <h2>Still open, and none of it is fixable by provisioning</h2>
  <table class="t"><tbody>${open}</tbody></table>

  <div class="tiny">
    <b>The worst one was silent.</b> 41 of their 57 stories had no acceptance criteria, and the
    story bodies on these boards are byte-identical to their titles, so the acceptance IS the
    instruction. Both boards would have opened looking complete and told them almost nothing. It
    was invisible because the generator only ever emits acceptance for ladder stories; everything
    else came from one-time backfills that ran in October, before these domains existed.
  </div>
  <div class="foot">AF9.8 pre-handoff audit &middot; session ${esc(D.SESSION)} &middot; measured in
    production 2026-12-02 &middot; nothing on this page is estimated</div>`;

  return shell('AF9.8 audit: safe to hand over', body);
}

/* ----------------------------------------------- page 2+: the register */

function buildRegister() {
  let lastArea = null;
  const rows = D.CHECKS.map(([area, check, verdict, note]) => {
    const head = area !== lastArea
      ? `<tr><td colspan="4" style="background:${C.BG_ALT};font-weight:700;
           color:${C.CHERRY_DEEP};font-size:8.6pt">${esc(area)}</td></tr>`
      : '';
    lastArea = area;
    return head + `
    <tr><td style="width:78px">${chip(verdict)}</td>
      <td style="font-weight:600;width:33%">${esc(check)}</td>
      <td style="color:${C.MUTED}">${esc(note)}</td></tr>`;
  }).join('');

  const body = `
  <h1>The full check register</h1>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">How these were chosen</div>
    <div class="headline">Not invented. Every table in the database that keys on a domain, an agent
      or a builder was enumerated, 32 of them, and the two new builders were diffed against the
      seven across each. Where the platform had its own checker, it was run rather than
      reimplemented.</div>
  </div>
  <div class="cards">
    <div class="card"><div class="n">${D.CHECKS.length}</div><div class="k">checks</div></div>
    <div class="card"><div class="n">${D.COUNTS.PASS || 0}</div><div class="k">pass</div></div>
    <div class="card"><div class="n">${D.COUNTS.FIXED || 0}</div><div class="k">fixed</div></div>
    <div class="card"><div class="n">${D.COUNTS.OPEN || 0}</div><div class="k">open</div></div>
    <div class="card"><div class="n">${D.COUNTS['NOT-OURS'] || 0}</div><div class="k">not ours</div></div>
  </div>
  <table class="t">
    <thead><tr><th>Verdict</th><th>Check</th><th>Measured</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="foot">AF9.8 check register &middot; session ${esc(D.SESSION)} &middot; production,
    2026-12-02</div>`;

  return shell('AF9.8 check register', body);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const out = [];
  for (const [slug, html, maxPages] of [
    ['AF98_AUDIT_SAFE_TO_HAND_OVER', buildOnePager(), 1],
    ['AF98_AUDIT_CHECK_REGISTER', buildRegister(), 0],
  ]) {
    const file = path.join(OUT, `${slug}.pdf`);
    const { pages } = await renderPdf({ html, outPath: file, landscape: true, maxPages, margin: '9mm' });
    const size = fs.statSync(file).size;
    const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    out.push({ slug, pages, size, sha: sha.slice(0, 12) });
    console.log(`${slug.padEnd(34)} ${pages} page(s)  ${String(size).padStart(7)} bytes  sha=${sha.slice(0, 12)}`);
  }
  if (out[0].sha === out[1].sha) throw new Error('the two PDFs are identical');
  if (out[0].size === out[1].size) throw new Error('the two PDFs share a byte size');
  console.log(`\nboth distinct. ${D.CHECKS.length} checks: ${JSON.stringify(D.COUNTS)}`);
}

if (require.main === module) main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
module.exports = { buildOnePager, buildRegister };
