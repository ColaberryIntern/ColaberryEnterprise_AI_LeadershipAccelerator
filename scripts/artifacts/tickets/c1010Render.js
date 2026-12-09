/**
 * C10.10's two deliverables: a one-page decision sheet and the full record.
 *
 * The one-pager does NOT lead with what was built. It leads with the number the business
 * runs on and the decision that number exists to inform, because "the PRs merged" is not
 * something anybody decides from. The measurement is the supporting column.
 */
const D = require('./c1010Data');
const { esc, baseCss, TOKENS, SEV, barChart } = require('../artifactTheme');
const { htmlDoc } = require('../renderArtifactPdf');

const money = (n) => '$' + Number(n).toLocaleString('en-US');

const css = () => `${baseCss()}
  .answer { border: 2px solid ${TOKENS.CHERRY_DEEP}; border-radius: 8px; padding: 11px 15px;
    margin: 9px 0; background: ${TOKENS.CHERRY_BG}; }
  .answer .big { font-size: 21px; font-weight: 700; color: ${TOKENS.CHERRY_DEEP}; line-height: 1.12; }
  .answer .sub { font-size: 10.5px; color: ${TOKENS.MUTED}; margin-top: 4px; line-height: 1.45; }
  .cols { display: flex; gap: 14px; align-items: flex-start; }
  .cols > div { flex: 1; min-width: 0; }
  .kpi { display: flex; gap: 8px; margin: 8px 0; }
  .kpi > div { flex: 1; border: 1px solid ${TOKENS.BORDER}; border-radius: 6px; padding: 7px 9px;
    background: ${TOKENS.BG_ALT}; }
  .kpi .n { font-size: 17px; font-weight: 700; color: ${TOKENS.CHERRY_DEEP}; line-height: 1.1; }
  .kpi .l { font-size: 8px; color: ${TOKENS.MUTED}; text-transform: uppercase;
    letter-spacing: .04em; margin-top: 3px; line-height: 1.25; }
  table.t { width: 100%; border-collapse: collapse; font-size: 9.5px; margin: 6px 0; }
  table.t th { text-align: left; background: ${TOKENS.BG_ALT}; padding: 4px 6px;
    border-bottom: 1.5px solid ${TOKENS.BORDER}; font-size: 8px; text-transform: uppercase;
    letter-spacing: .03em; color: ${TOKENS.MUTED}; }
  table.t td { padding: 4px 6px; border-bottom: 1px solid ${TOKENS.BORDER}; vertical-align: top;
    line-height: 1.4; }
  table.t td.num { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
  .box { border-left: 3px solid ${TOKENS.CHERRY}; background: ${TOKENS.CHERRY_BG};
    padding: 7px 10px; margin: 8px 0; font-size: 10px; line-height: 1.45; }
  .chip { display: inline-block; font-size: 7.5px; font-weight: 700; padding: 1px 6px;
    border-radius: 9px; text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; }
  .chip.ok { background: #e8f3e9; color: ${SEV.ok}; }
  .chip.watch { background: #fff6e5; color: ${SEV.watch}; }
  .chip.bad { background: #fdecea; color: ${SEV.bad}; }
  .chip.none { background: ${TOKENS.BG_ALT}; color: ${TOKENS.MUTED}; }
  .sec { font-size: 8.5px; text-transform: uppercase; letter-spacing: .06em;
    color: ${TOKENS.MUTED}; font-weight: 700; margin: 10px 0 3px; }
  h2 { font-size: 14px; margin: 16px 0 6px; }
  h3 { font-size: 11.5px; margin: 13px 0 4px; color: ${TOKENS.CHERRY_DEEP}; }
  p { font-size: 11px; line-height: 1.55; margin: 6px 0; }
  ul { font-size: 10.5px; line-height: 1.55; margin: 6px 0 6px 18px; padding: 0; }
  li { margin: 3px 0; }
  .bug { border: 1px solid ${TOKENS.BORDER}; border-radius: 6px; padding: 9px 12px;
    margin: 9px 0; font-size: 10.5px; line-height: 1.5; }
  .bug h4 { margin: 0 0 5px; font-size: 11.5px; color: ${TOKENS.CHERRY_DEEP}; }
  .bug .lab { font-size: 8px; text-transform: uppercase; letter-spacing: .05em;
    color: ${TOKENS.MUTED}; font-weight: 700; margin-top: 6px; }
  .opt { border: 1px solid ${TOKENS.BORDER}; border-left-width: 3px; border-radius: 5px;
    padding: 6px 9px; margin: 5px 0; font-size: 9.5px; line-height: 1.4; }
  .opt.ok { border-left-color: ${SEV.ok}; }
  .opt.watch { border-left-color: ${SEV.watch}; }
  .opt.bad { border-left-color: ${SEV.bad}; }
  .opt b { font-size: 10px; }
  .opt .r { color: ${TOKENS.MUTED}; }
  .foot { font-size: 8px; color: ${TOKENS.MUTED}; margin-top: 8px; line-height: 1.4; }
`;

const TONE_COLOR = { ok: SEV.ok, watch: SEV.watch, bad: SEV.bad, none: TOKENS.MUTED };

/* ── the one-page decision sheet ──────────────────────────────────────────── */

function buildVisual() {
  const healthChart = barChart({
    rows: D.HEALTH.map((h) => ({
      label: h.label, value: h.value, display: String(h.value), color: TONE_COLOR[h.tone],
    })),
    width: 610, barH: 17, gap: 6, labelW: 240,
  });

  const windowChart = barChart({
    rows: D.WINDOWS.map((w) => ({
      label: w.label, value: w.value, display: money(w.value),
      color: /committed/i.test(w.label) ? TOKENS.CHERRY_DEEP : TOKENS.CHERRY,
    })),
    width: 610, barH: 17, gap: 6, labelW: 240,
  });

  const bugStrip = D.BUGS.map((b) => `
    <div class="opt bad"><b>${esc(b.title)}</b><br>
    <span class="r">${esc(b.cost)}</span></div>`).join('');

  const options = D.DECISION.options.map((o) => `
    <div class="opt ${o.tone}"><b>${esc(o.label)}</b> &mdash; ${esc(o.cost)}<br>
    <span class="r">${esc(o.risk)}</span></div>`).join('');

  const body = `
  <h1>${esc(D.TICKET.code)} &middot; The legacy book, measured</h1>
  <div class="answer">
    <div class="big">${esc(D.VERDICT.monthly)} a month, not ${esc(D.VERDICT.wasCommitted)}</div>
    <div class="sub">Measured at the processor over ${esc(D.VERDICT.basis)}, and
    ${esc(D.VERDICT.direction)}. The old figure was ${esc(D.VERDICT.wasHow)}.</div>
  </div>

  <div class="kpi">
    <div><div class="n">${D.COUNTS.billed}</div><div class="l">Schedules billed</div></div>
    <div><div class="n">${D.COUNTS.collecting}</div><div class="l">Actually collecting</div></div>
    <div><div class="n">${D.COUNTS.suspendedTotal}</div><div class="l">Dead ones suspended</div></div>
    <div><div class="n">${esc(D.REALIZATION.rate)}</div><div class="l">Of billed dollars clear</div></div>
    <div><div class="n">${money(D.COUNTS.retriesStoppedMonthly)}</div><div class="l">Monthly failed retries stopped (est.)</div></div>
  </div>

  <div class="cols">
    <div>
      <div class="sec">What the 138 billed schedules are doing</div>
      ${healthChart}
      <div class="sec">The same book over four windows</div>
      ${windowChart}
      <div class="foot">Nearly flat on purpose: the spread from the twelve-month average to
      November alone is 12%. That is the decline, and it is why the three-month figure is
      the one committed rather than the twelve-month one.</div>
      <div class="sec">What the measurement had to get past</div>
      ${bugStrip}
      <div class="foot">Revenue is unchanged by the ${D.COUNTS.suspendedTotal} suspends, by
      design: those schedules were collecting nothing. What stops is the failed drafting,
      and an NSF fee for the customer every time one bounced.</div>
    </div>
    <div>
      <div class="sec">The decision this measurement exists for</div>
      <div class="box"><strong>${esc(D.DECISION.question)}</strong><br>
      ${esc(D.DECISION.whyNow)}</div>
      ${options}
      <div class="box"><strong>Recommended:</strong> ${esc(D.DECISION.recommendation)}</div>
      <div class="sec">Shipped</div>
      <table class="t">
        <tr><th>PR</th><th>What</th><th>State</th></tr>
        ${D.SHIPPED.map((s) => `<tr><td class="num">#${esc(s.pr)}</td><td>${esc(s.what)}</td>
          <td><span class="chip ok">${esc(s.state)}</span></td></tr>`).join('')}
      </table>
    </div>
  </div>
  <div class="foot">${esc(D.TICKET.code)} &middot; ${esc(D.TICKET.name)} &middot; as of
  ${esc(D.TICKET.asOf)}. Every figure read charge by charge over ${esc(D.TICKET.window)};
  only the stopped-retry total is an estimate.</div>`;

  return htmlDoc({ title: `${D.TICKET.code} decision sheet`, css: css(), body });
}

/* ── the full record ──────────────────────────────────────────────────────── */

function buildDocument() {
  const bugs = D.BUGS.map((b) => `
    <div class="bug">
      <h4>${b.n}. ${esc(b.title)}</h4>
      <div>${esc(b.what)}</div>
      <div class="lab">What it cost</div><div>${esc(b.cost)}</div>
      <div class="lab">How we know</div><div>${esc(b.proof)}</div>
      <div class="lab">Fixed by</div><div>${esc(b.fix)}</div>
    </div>`).join('');

  const body = `
  <h1>${esc(D.TICKET.code)} &middot; ${esc(D.TICKET.name)}</h1>

  <div class="box">
    <strong>ASKED:</strong> what is the legacy Data Analytics subscription book actually
    worth, measured rather than assumed?<br>
    <strong>DELIVERED:</strong> ${esc(D.VERDICT.monthly)} a month, read charge by charge at
    the processor over ${esc(D.TICKET.window)}, with ${D.COUNTS.suspendedTotal} dead
    schedules stopped and two scoping errors found and fixed along the way.
  </div>

  <h2>Takeaway</h2>
  <p>The book is <strong>${esc(D.VERDICT.monthly)} a month</strong> and
  ${esc(D.VERDICT.direction)}. It was carried as ${esc(D.VERDICT.wasCommitted)}, which was
  ${esc(D.VERDICT.wasHow)}. ${esc(D.COUNTS.billed)} schedules are being billed and only
  ${esc(D.COUNTS.collecting)} ever collect anything, so budgeting a retention offer against
  the billed count would overstate the addressable book by 1.9 times.</p>

  <p>The measurement moved twice in two days, and both moves came from finding a scoping
  error rather than from the business changing. That is the part worth remembering: both
  errors produced plausible, confident, wrong numbers while every test passed.</p>

  <h2>What was measured, and how</h2>
  <table class="t">
    <tr><th>Window</th><th>Monthly</th></tr>
    ${D.WINDOWS.map((w) => `<tr><td>${esc(w.label)}</td>
      <td class="num">${money(w.value)}</td></tr>`).join('')}
  </table>
  <p>Charges were read one at a time from PaySimple's own payment history and scoped to the
  legacy book by an origin rule over the subscriptions table and the charge ledger. Each
  schedule's live status was read directly rather than inferred from the aggregate. The
  three-month figure is the one committed, because the book is declining and a twelve-month
  average overstates today by about 10%.</p>

  <h3>Where the 138 schedules stand</h3>
  <table class="t">
    <tr><th>Grade</th><th>Count</th></tr>
    ${D.HEALTH.map((h) => `<tr><td><span class="chip ${h.tone}">${esc(h.label)}</span></td>
      <td class="num">${h.value}</td></tr>`).join('')}
    <tr><td><strong>Billed</strong></td><td class="num"><strong>${D.COUNTS.billed}</strong></td></tr>
  </table>
  <p>The ${D.COUNTS.zombies} zombies were ${Math.round((D.COUNTS.zombies / D.COUNTS.billed) * 100)}%
  of the book and produced 77% of all failed dollars, ${money(D.COUNTS.zombieFailedDollars)}
  over the health window, while collecting nothing.</p>

  <h2>The two scoping errors</h2>
  ${bugs}

  <h2>The realization rate</h2>
  <p>Only <strong>${esc(D.REALIZATION.rate)}</strong> of every billed dollar clears:
  ${money(D.REALIZATION.settled)} collected of ${money(D.REALIZATION.attempted)} attempted,
  with ${esc(D.REALIZATION.chargeFailureRate)} of individual charges failing. The rate had
  been carried at ${esc(D.REALIZATION.was)}.</p>
  <p>Two independent routes agree. Add the missing ReverseNSF dollars back to the October
  window and ${money(D.REALIZATION.wasSettled)} of ${money(D.REALIZATION.adjustedAttempted)}
  is ${esc(D.REALIZATION.rate)}. Measure the twelve months from scratch and
  ${money(D.REALIZATION.settled)} of ${money(D.REALIZATION.attempted)} is also
  ${esc(D.REALIZATION.rate)}. <strong>That is corroboration, not proof</strong>, because the
  ReverseNSF total came from the December sweep rather than the October one.</p>
  <p>The rate is not a parameter inside the turnaround plan: every realized figure there is
  a hardcoded product of nominal and rate. Changing the rate alone would have left the file
  disagreeing with itself while its own self-checks still passed, so every derived figure
  was recomputed in the same change. Planning against nominal billings now overstates cash
  by ${esc(D.REALIZATION.overstatement)}.</p>

  <h3>What a lower realization costs, which is not obvious</h3>
  <p>A lower realization needs <strong>more</strong> members, not fewer.</p>
  <table class="t">
    <tr><th>Target</th><th>Was</th><th>Now</th></tr>
    ${D.CONSEQUENCES.map((c) => `<tr><td>${esc(c.label)}</td>
      <td class="num">${esc(c.was)}</td><td class="num">${esc(c.now)}</td></tr>`).join('')}
  </table>

  <h2>What was changed in production</h2>
  <table class="t">
    <tr><th>When</th><th>What</th><th>Verified</th></tr>
    ${D.PRODUCTION.map((p) => `<tr><td>${esc(p.when)}</td><td>${esc(p.what)}</td>
      <td>${esc(p.verified)}</td></tr>`).join('')}
  </table>
  <p>${D.COUNTS.suspendedTotal} schedules in total, stopping roughly
  ${money(D.COUNTS.retriesStoppedMonthly)} a month of failed drafts. <strong>Revenue is
  unchanged by this, by design</strong>: none of them were collecting. Suspend is a
  reversible state change and every charge history stays readable. Nobody was emailed.</p>
  <p>The last two did not go through the rule's path. The suspend script refuses anything
  that ever collected, and both of those had collected before going dark, so rather than
  weaken that guard they went through a separate path with a hardcoded two-id allowlist. A
  rule decided ${D.COUNTS.suspendedByRule}; a human decided ${D.COUNTS.suspendedByDecision}.</p>

  <h2>Evidence</h2>
  <table class="t">
    <tr><th>Check</th><th>Result</th></tr>
    ${D.EVIDENCE.map((e) => `<tr><td>${esc(e.what)}</td><td>${esc(e.detail)}</td></tr>`).join('')}
  </table>
  <table class="t">
    <tr><th>PR</th><th>What</th><th>State</th></tr>
    ${D.SHIPPED.map((s) => `<tr><td class="num">#${esc(s.pr)}</td><td>${esc(s.what)}</td>
      <td><span class="chip ok">${esc(s.state)}</span></td></tr>`).join('')}
  </table>

  <h2>The decision this does not make</h2>
  <div class="box"><strong>${esc(D.DECISION.question)}</strong><br>
  ${esc(D.DECISION.whyNow)}</div>
  <table class="t">
    <tr><th>Option</th><th>Cost</th><th>Risk</th></tr>
    ${D.DECISION.options.map((o) => `<tr><td>${esc(o.label)}</td><td>${esc(o.cost)}</td>
      <td>${esc(o.risk)}</td></tr>`).join('')}
  </table>
  <p><strong>Recommended:</strong> ${esc(D.DECISION.recommendation)}</p>

  <h2>What this does not establish</h2>
  <ul>${D.LIMITS.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>

  <div class="foot">${esc(D.TICKET.code)} &middot; ${esc(D.TICKET.list)} &middot; as of
  ${esc(D.TICKET.asOf)}. Per-schedule ledgers and customer identities live in the Basecamp
  comments on this ticket and deliberately not in the repository, which is public.</div>`;

  return htmlDoc({ title: `${D.TICKET.code} record`, css: css(), body });
}

module.exports = { buildVisual, buildDocument };
