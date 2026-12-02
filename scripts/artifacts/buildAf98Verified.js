/**
 * AF9.8 closeout evidence: all three acceptance criteria met, measured in production.
 *
 *   ARTIFACT_CHROMIUM=<chrome> node scripts/artifacts/buildAf98Verified.js
 *
 * ## Why this exists rather than reusing the earlier artifact
 *
 * `AF1227_NOT_ESTABLISHED.pdf` was attached to this ticket earlier the same evening and states
 * "agent_id is null on both domains, not a fabricated id". That was true when it was written and
 * is FALSE now, because the deploy ran the boot seed. A ticket carrying a stale claim is worse
 * than one carrying none, so this page supersedes that line explicitly rather than quietly
 * sitting next to it.
 *
 * Output: docs/artifacts/AF98-VERIFIED-2026-12-02 (gitignored; this repo is public).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const { TOKENS, SEV, esc, baseCss } = require('./artifactTheme');

const C = TOKENS;
const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'AF98-VERIFIED-2026-12-02');
const SLUG = 'AF98_ALL_THREE_CRITERIA_MET';

/** Measured in production 2026-12-02 after deploying db938de4045b. */
const DOMAINS = [
  ['admissions', 'Kalkidan Bezabeh', 'AdmissionsDomainAgent', 'taiwo@colaberry.com', false, 'observe', 0],
  ['communications', 'Megan Dimiyo-Mbenoun', 'CommunicationsDomainAgent', 'jackie@colaberry.com', true, 'observe', 0],
  // Dara is the ONE row that differs, and the table must show that rather than printing the
  // floor for all nine: she is enabled, at communicate, with six tools.
  ['curriculum', 'Ruth Kumera', 'Dara', 'swati@colaberry.com', false, 'communicate', 6],
  ['internship', 'Tashima Diah', 'InternshipDomainAgent', 'dhee@colaberry.com', false, 'observe', 0],
  ['marketing', 'Sarbjit Kaur', 'MarketingDomainAgent', 'sohail@colaberry.com', false, 'observe', 0],
  ['platform', 'Quincy Nkwain Ninying', 'PlatformDomainAgent', 'kes@colaberry.com', false, 'observe', 0],
  ['product_experience', 'Mihret Netsereab', 'ProductExperienceDomainAgent', 'aleem@colaberry.com', false, 'observe', 0],
  ['recruiting', 'Harpreet Kaur', 'RecruitingDomainAgent', 'vivek@colaberry.com', true, 'observe', 0],
  ['sales', 'Victoria Spencer-Auber', 'SalesDomainAgent', 'roselen@colaberry.com', false, 'observe', 0],
];

const CRITERIA = [
  ['Both named to an agent', 'Harpreet owns recruiting, Megan owns communications, both verified_active.', true],
  ['Both boards carry the same story set', 'All seven ladder rungs on both, the same set every other builder has.', true],
  ['Registered with an accountable human, the same way as the other seven',
    'Agent row, agent_id linked, reports_to_type human, reporting to Vivek and Jackie.', true],
];

const PAGE_CSS = `
  body { font-size: 10pt; }
  h1 { font-size: 17pt; margin-bottom: 2px; }
  h2 { font-size: 10.5pt; margin: 10px 0 3px; border-bottom-width: 1.5px; padding-bottom: 3px; }
  .rule { margin: 7px 0 10px; height: 3px; }
  .takeaway { padding: 8px 12px; margin-bottom: 9px; }
  .takeaway .headline { font-size: 12pt; }
  .takeaway .label { font-size: 8.6pt; }
  .foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 8pt; color: ${C.MUTED};
          border-top: 1px solid ${C.BORDER}; padding-top: 4px; }
  table.t { width: 100%; border-collapse: collapse; margin: 3px 0 0; }
  table.t th { font-size: 8.3pt; padding: 4px 7px; }
  table.t td { font-size: 8.6pt; padding: 3px 7px; border-bottom: 1px solid ${C.BORDER};
               vertical-align: top; line-height: 1.3; }
  .mono { font-family: Consolas, monospace; font-size: 8.2pt; }
  .chip { font-size: 8pt; padding: 2px 8px; border-radius: 3px; color: #fff; font-weight: 700; }
  .tiny { font-size: 8.2pt; color: ${C.MUTED}; line-height: 1.38; margin-top: 9px; }
  .tiny b { color: ${C.CHERRY_DEEP}; }
  .two { display: flex; gap: 14px; }
  .two > * { flex: 1; min-width: 0; }
  .note { padding: 8px 11px; margin: 9px 0 0; font-size: 8.7pt; overflow-wrap: anywhere; }
`;

function buildVisual() {
  const rows = DOMAINS.map(([key, who, agent, mgr, isNew, autonomy, tools]) => `
    <tr${isNew ? ` style="background:${C.CHERRY_BG}"` : ''}>
      <td class="mono" style="width:16%">${esc(key)}${isNew ? ' <b>NEW</b>' : ''}</td>
      <td style="width:21%">${esc(who)}</td>
      <td class="mono" style="width:26%">${esc(agent)}</td>
      <td style="width:19%">${esc(mgr)}</td>
      <td style="width:96px"><span class="chip" style="background:${
        autonomy === 'observe' ? SEV.ok : SEV.watch}">${esc(autonomy)}</span></td>
      <td style="width:58px;text-align:right">${tools} ${tools === 1 ? 'tool' : 'tools'}</td>
    </tr>`).join('');

  const crit = CRITERIA.map(([what, how, ok], i) => `
    <tr><td style="width:18px">${ok
      ? `<span class="chip" style="background:${SEV.ok}">${i + 1}</span>`
      : `<span class="chip" style="background:${SEV.bad}">${i + 1}</span>`}</td>
      <td style="font-weight:700;width:38%">${esc(what)}</td>
      <td style="color:${C.MUTED}">${esc(how)}</td></tr>`).join('');

  const body = `
  <h1>AF9.8: all three criteria met, measured in production</h1>
  <div class="rule"></div>
  <div class="takeaway">
    <div class="label">What changed since the last comment on this ticket</div>
    <div class="headline">It was two of three. The deploy ran the boot seed, so both agents now
      exist, are linked to their domain, and report to a named human. Nine of nine assigned
      domains are now registered identically.</div>
  </div>

  <h2>The acceptance, line by line</h2>
  <table class="t"><tbody>${crit}</tbody></table>

  <h2>Every assigned domain, side by side</h2>
  <table class="t">
    <thead><tr><th>Domain</th><th>Builder</th><th>Agent</th><th>Reports to</th><th>Autonomy</th>
      <th style="text-align:right">Tools</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="two">
    <div class="note good">
      <b>Both created at the Release Zero floor.</b> Disabled, status idle, autonomy observe, zero
      tools granted, no schedule. They can be seen and addressed; they cannot act. Curriculum is
      the one row that differs, because Dara is further along and already carries six tools.
    </div>
    <div class="note warn">
      <b>This supersedes a line on an earlier attachment.</b> The "what this release does not
      establish" page on this ticket says agent_id is null on both domains. That was true when it
      was written this evening and is false now. The rest of that page still stands.
    </div>
  </div>

  <div class="tiny">
    <b>Done as two registry entries, not two hand-written rows.</b> linkDomainAgents fills the
    agent_id from the registry, and seedDomainAgentIdentities reads each domain's manager and
    writes the reporting line, so the managers set when the domains were provisioned are where
    Vivek and Jackie came from. Nothing here was typed into the database by hand.
  </div>
  <div class="foot">AF9.8 &middot; verified in production 2026-12-02 after deploying db938de4045b
    &middot; session CC-20261201-h8m2 &middot; every value read from the live database</div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>AF9.8 verified</title>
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
module.exports = { buildVisual, DOMAINS, CRITERIA };
