/**
 * C3.17 renderers: the one-page visual and the document. Both read c317Data, never their own
 * arithmetic, so the two PDFs cannot disagree.
 */
const D = require('./c317Data');
const { esc, baseCss, barChart, SEV } = require('../artifactTheme');
const { htmlDoc } = require('../renderArtifactPdf');

const BASE = 300;

function marginColor(pct) {
  if (pct < 0) return SEV.bad;
  if (pct < 0.15) return SEV.watch;
  return SEV.ok;
}

function gridTable(students, overrides) {
  const g = D.grid(students, overrides);
  const head = D.DISCOUNTS.map((d) => `<th style="text-align:right">${d ? D.pct(d) + ' discount' : 'List price'}</th>`).join('');
  const rows = g.map((r) => `<tr><td><strong>${esc(r.label)}</strong><div class="meta">${esc(r.note)}</div></td>${
    r.cells.map((c) => `<td style="text-align:right;color:${marginColor(c.marginPct)};font-weight:700">${D.lakh(c.margin)}<div class="meta" style="font-weight:400">${D.pct(c.marginPct)} of our share</div></td>`).join('')}</tr>`).join('');
  return `<table><tr><th>Revenue split</th>${head}</tr>${rows}</table>`;
}

function headline() {
  const be = D.breakEvenShare(BASE, 0.25, D.STRESS_OVERRIDES);
  return `Rs 60,000 works if Colaberry keeps at least half of what Knimbus collects. `
    + `With hands-on mentoring and a 25% batch discount we need ${D.pct(be)} just to break even, `
    + `so the split and the discount are the two numbers not to agree on Saturday.`;
}

const css = baseCss() + `
  .two { display: flex; gap: 16px; } .two > div { flex: 1; }
  .big { font-size: 20pt; font-weight: 700; color: var(--cherry-deep); line-height: 1.1; }
  .kpis { display: flex; gap: 10px; margin: 8px 0 10px; }
  .kpi { flex: 1; border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; }
  .kpi .l { font-size: 7.8pt; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 700; }
  .est { display:inline-block; font-size:7pt; font-weight:700; color:#b26a00; border:1px solid #b26a00; border-radius:8px; padding:0 5px; }
  ul { margin: 4px 0 8px 18px; padding: 0; } li { margin-bottom: 3px; }
`;

function buildVisual() {
  const c300 = D.deliveryCost(BASE); const s300 = D.deliveryCost(BASE, D.STRESS_OVERRIDES);
  const bars = [
    { label: 'Price per student', value: D.DEAL.listPrice, color: '#2b6cb0' },
    { label: 'To us at 70/30, list price', value: D.scenario({ students: BASE, share: 0.7, discount: 0 }).perStudentToUs, color: SEV.ok },
    { label: 'To us at 50/50, 25% off', value: D.scenario({ students: BASE, share: 0.5, discount: 0.25 }).perStudentToUs, color: SEV.watch },
    { label: 'To us at 30/70, 25% off', value: D.scenario({ students: BASE, share: 0.3, discount: 0.25 }).perStudentToUs, color: SEV.bad },
    { label: 'Delivery cost, lean', value: c300.perStudent, color: '#4a5568' },
    { label: 'Delivery cost, hands-on', value: s300.perStudent, color: '#1a202c' },
  ];
  const body = `
  <div class="meta">C3.17 &middot; Knimbus AI FDE Internships &middot; ${esc(D.AS_OF)} &middot; ${esc(D.SESSION)}</div>
  <h1>Does Rs 60,000 per student survive the split, the discounts and delivery?</h1>
  <div class="rule"></div>
  <div class="takeaway"><div class="label">Takeaway</div><div class="headline">${esc(headline())}</div></div>
  <div class="two">
    <div>
      <h3>Rupees per student: what reaches us vs what it costs (${BASE} students)</h3>
      ${barChart({ rows: bars.map((b) => ({ label: b.label, value: b.value, color: b.color, display: D.inr(b.value) })), max: D.DEAL.listPrice, width: 470, labelW: 170, barH: 18, gap: 6 })}
      <div class="meta">Delivery cost rates are estimates <span class="est">EST</span>. Hands-on = 1 mentor per 10 students instead of 1 per 25.</div>
    </div>
    <div>
      <h3>Colaberry margin, ${BASE} students, hands-on mentoring</h3>
      ${gridTable(BASE, D.STRESS_OVERRIDES)}
      <div class="kpis">
        <div class="kpi"><div class="l">Break-even share, lean</div><div class="big">${D.pct(D.breakEvenShare(BASE, 0))} to ${D.pct(D.breakEvenShare(BASE, 0.25))}</div></div>
        <div class="kpi"><div class="l">Break-even share, hands-on</div><div class="big">${D.pct(D.breakEvenShare(BASE, 0, D.STRESS_OVERRIDES))} to ${D.pct(D.breakEvenShare(BASE, 0.25, D.STRESS_OVERRIDES))}</div></div>
      </div>
    </div>
  </div>
  <div class="meta">Revenue excludes GST. USD at Rs ${D.FX} (assumption). Price, batch sizes and commitments are quoted from the 2 Dec thread; every cost rate is an estimate to be replaced with Rama Mohan's real India rates.</div>`;
  return htmlDoc({ title: 'C3.17 one page', css, body });
}

function costTable(students, overrides) {
  const c = D.deliveryCost(students, overrides);
  const byKey = Object.fromEntries(D.COST_LINES.map((l) => [l.key, l]));
  const rows = c.rows.map((r) => `<tr><td>${esc(r.label)} <span class="est">EST</span><div class="meta">${esc(byKey[r.key].basis)}</div></td><td style="text-align:right">${r.heads == null ? '' : r.heads}</td><td style="text-align:right">${D.inr(r.cost)}</td></tr>`).join('');
  return `<table><tr><th>Cost line</th><th style="text-align:right">Heads</th><th style="text-align:right">Cost</th></tr>${rows}
  <tr><td><strong>Total</strong></td><td></td><td style="text-align:right"><strong>${D.inr(c.total)}</strong><div class="meta">${D.inr(c.perStudent)} per student, about ${D.usd(c.perStudent)}</div></td></tr></table>`;
}

function buildDocument() {
  const body = `
  <div class="meta">C3.17 &middot; ${esc(D.AS_OF)} &middot; ${esc(D.SESSION)} &middot; ${esc(D.TICKET_URL)}</div>
  <h1>Knimbus AI FDE Internships: unit economics at Rs 60,000 per student</h1>
  <div class="rule"></div>
  <p><strong>Asked:</strong> before the next Knimbus call, can the program Rama Mohan agreed on 2 December be delivered at the agreed price, and what must we not give away? <strong>Delivered:</strong> a cost model across both batch sizes, three revenue splits and three discount levels, with the break-even split for each.</p>
  <div class="takeaway"><div class="label">Takeaway</div><div class="headline">${esc(headline())}</div></div>

  <h2>What is already agreed, and what is not</h2>
  <p>${esc(D.DEAL.shape)} First batch ${D.DEAL.batches.join(' to ')} students, ${esc(D.DEAL.start)}. Price ${D.inr(D.DEAL.listPrice)} per student, ${esc(D.DEAL.taxNote)}</p>
  <h3>Committed in writing by Colaberry</h3><ul>${D.DEAL.committed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <h3>Not settled</h3><ul>${D.DEAL.open.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>

  <h2>Margin to Colaberry, ${BASE} students</h2>
  <h3>Lean mentoring (1 per 25)</h3>${gridTable(BASE)}
  <h3>Hands-on mentoring (1 per 10)</h3>${gridTable(BASE, D.STRESS_OVERRIDES)}
  <h2>Margin to Colaberry, 500 students</h2>
  <h3>Lean mentoring (1 per 25)</h3>${gridTable(500)}
  <h3>Hands-on mentoring (1 per 10)</h3>${gridTable(500, D.STRESS_OVERRIDES)}

  <h2>Delivery cost, ${BASE} students, lean mentoring</h2>${costTable(BASE)}

  <h2>What the numbers say</h2>
  <ul>
    <li><strong>The price is not the problem.</strong> At ${D.inr(D.deliveryCost(BASE).perStudent)} to ${D.inr(D.deliveryCost(BASE, D.STRESS_OVERRIDES).perStudent)} per student to deliver, Rs 60,000 leaves room, provided enough of it reaches us.</li>
    <li><strong>The split is.</strong> Ram's 27 October "30% revenue share" does not say whose 30% it is. Read as Knimbus's cut, every scenario here makes money. Read as ours, the hands-on case loses money at every discount level.</li>
    <li><strong>Discounts stack with the split.</strong> At 50/50 and hands-on mentoring, a 25% batch discount leaves a ${D.pct(D.scenario({ students: BASE, share: 0.5, discount: 0.25, overrides: D.STRESS_OVERRIDES }).marginPct)} margin. Agreeing a discount schedule before the split is fixed is how this goes negative.</li>
    <li><strong>Scale helps less than it looks.</strong> Most cost is headcount that grows with students, so 500 students moves the break-even share by only a few points.</li>
  </ul>

  <h2>What this does not establish</h2>
  <ul>
    <li>Every cost rate is an estimate. No India trainer or mentor rate exists in any record we can read. Rama Mohan's real rates replace these and the model reruns in seconds.</li>
    <li>Sourcing 60 to 100 live company projects is modeled as one liaison per 150 students. If partner companies expect to be paid, that line is wrong in the direction that hurts.</li>
    <li>It assumes students carry their own Claude Code seat and API key, as our own interns do. If we carry them, add about Rs 3,500 per student for two months.</li>
    <li>It says nothing about the India GCC staffing line (C3.16) or the open platform-price conflict (C3.14), which this program now sits alongside rather than replaces.</li>
    <li>"Credit-bearing" and the internship certificate: we prepare and verify, we do not award or accredit (CLM-026). Credit has to come from the institution.</li>
  </ul>`;
  return htmlDoc({ title: 'C3.17 document', css, body });
}

module.exports = { buildVisual, buildDocument, headline };
