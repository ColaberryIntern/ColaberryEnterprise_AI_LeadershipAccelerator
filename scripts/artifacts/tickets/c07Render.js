/**
 * C0.7 artifact renderers.
 *
 *   buildVisual()   one landscape page. The decision: what account 4300 actually is.
 *   buildDocument() the portrait record: method, every month, April, and what is still owed.
 *
 * No customer names reach either page; c07Data.js does not carry any.
 */

const D = require('./c07Data');
const { esc, baseCss, TOKENS, SEV, barChart } = require('../artifactTheme');
const { htmlDoc } = require('../renderArtifactPdf');

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const usd2 = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n) => `${n.toFixed(1)}%`;
const MONTH_LABEL = {
  '2026-01': 'Jan', '2026-02': 'Feb', '2026-03': 'Mar', '2026-04': 'Apr',
  '2026-05': 'May', '2026-06': 'Jun', '2026-07': 'Jul', '2026-08': 'Aug',
};

function css() {
  return `${baseCss()}
  .lede { font-size: 15px; font-weight: 700; line-height: 1.32; margin: 0 0 3mm; }
  .sub { font-size: 9.5px; color: ${TOKENS.MUTED}; margin: 0 0 3mm; line-height: 1.4; }
  .cols { display: flex; gap: 6mm; align-items: flex-start; }
  .col { flex: 1; min-width: 0; }
  .panel { border: 1px solid ${TOKENS.BORDER}; border-left: 3px solid ${TOKENS.CHERRY};
           padding: 2.6mm 3mm; margin: 0 0 3mm; }
  .panel.ok { border-left-color: ${SEV.ok}; }
  .panel.watch { border-left-color: ${SEV.watch}; }
  .panel.bad { border-left-color: ${SEV.bad}; }
  .ph { font-size: 8px; text-transform: uppercase; letter-spacing: .07em;
        color: ${TOKENS.MUTED}; font-weight: 700; margin: 0 0 1.6mm; }
  .big { font-size: 17px; font-weight: 700; line-height: 1.1; }
  .note { font-size: 8.5px; color: ${TOKENS.INK}; line-height: 1.42; margin: 1.4mm 0 0; }
  table { width: 100%; border-collapse: collapse; font-size: 8.5px; }
  th { text-align: right; font-weight: 700; color: ${TOKENS.MUTED}; font-size: 7.6px;
       text-transform: uppercase; letter-spacing: .05em; padding: 1mm 1.2mm;
       border-bottom: 1px solid ${TOKENS.BORDER}; }
  th.l, td.l { text-align: left; }
  td { text-align: right; padding: 1mm 1.2mm; border-bottom: 1px solid #f1f1f1; }
  tr.tot td { font-weight: 700; border-top: 1.4px solid ${TOKENS.INK};
              border-bottom: none; background: ${TOKENS.BG_ALT}; }
  .neg { color: ${SEV.bad}; }
  .flag { display: inline-block; font-size: 7.4px; font-weight: 700; padding: .6mm 1.4mm;
          border-radius: 2px; background: ${TOKENS.CHERRY_BG}; color: ${TOKENS.CHERRY_DEEP};
          text-transform: uppercase; letter-spacing: .05em; }
  ul { margin: 1.2mm 0 0; padding-left: 4mm; }
  li { font-size: 8.5px; line-height: 1.45; margin: 0 0 1mm; }
  .foot { font-size: 7.4px; color: ${TOKENS.MUTED}; margin-top: 2.5mm; line-height: 1.4; }
  h2 { font-size: 11px; margin: 5mm 0 2mm; color: ${TOKENS.CHERRY_DEEP}; }
  h2:first-of-type { margin-top: 0; }
  `;
}

/* ── one page: what the account is ─────────────────────────────────────────── */

function buildVisual() {
  const compChart = barChart({
    rows: D.COMPOSITION.map((c, i) => ({
      label: c.what,
      value: c.measured,
      display: `${usd(c.measured)}  ${pct((100 * c.measured) / D.TOTALS.pnl)}`,
      // Color carries the argument: the two neutral bars are the mundane bulk nobody
      // expected, green is the placement income everyone believes the whole line to be,
      // and red is the only part still unmeasured.
      color: ['#4a5568', '#718096', TOKENS.LEAF, SEV.bad][i],
    })),
    max: D.TOTALS.pnl,
    labelW: 215,
    barH: 19,
    gap: 7,
  });

  const residualChart = barChart({
    rows: D.MONTHS.map((mo) => {
      const r = D.PNL_4300[mo] - D.MEASURED[mo].settled;
      return {
        label: MONTH_LABEL[mo],
        value: Math.abs(r),
        display: `${r < 0 ? '-' : '+'}${usd(Math.abs(r))}`,
        color: r < 0 ? SEV.ok : (mo === '2026-04' ? SEV.bad : SEV.watch),
      };
    }),
    max: 15000,
    labelW: 42,
    barH: 14,
    gap: 5,
  });

  const body = `
  <p class="lede">Account 4300 is not placement income: that is
  ${pct((100 * D.TOTALS.isa) / D.TOTALS.pnl)} of it.
  ${pct((100 * D.TOTALS.recurring) / D.TOTALS.pnl)} is recurring drafts, and the
  ${usd(D.TOTALS.residual)} the processor cannot see is the only part still waiting on the
  ledger.</p>
  <p class="sub">${esc(D.TICKET.code)} &middot; January to August 2026 &middot;
  ${D.TOTALS.settledPayments} settled charges read out of the complete
  ${D.TOTALS.historyPulled.toLocaleString('en-US')}-payment account history, 2026-12-08.
  The QuickBooks transaction detail this ticket asks for has still not arrived, so nothing
  below is an estimate of the categories: it is the processor's own record, which bounds the
  unknown instead of guessing at it.</p>

  <div class="cols">
    <div class="col">
      <div class="panel">
        <p class="ph">What is inside the ${usd(D.TOTALS.pnl)} the P&amp;L calls 4300</p>
        ${compChart}
        <p class="note"><b>Placement fees are ${pct((100 * D.TOTALS.isa) / D.TOTALS.pnl)} of
        the account.</b> The name says the whole line is placement income. Four payers
        account for ${usd2(D.TOTALS.isa)} of it. Recurring and one-off are split by how the
        charge was collected, not by what was sold, because only the memo column can do
        that: two of the four placement payers collect through recurring schedules, so they
        are removed first rather than filed as subscribers.</p>
      </div>
      <div class="panel ok">
        <p class="ph">The old estimate held</p>
        <p class="note">C0.6 guessed these shares at 63 / 16 / 11.3 / 10 percent. Measured,
        they are ${D.COMPOSITION.map((c) => pct((100 * c.measured) / D.TOTALS.pnl)).join(' / ')}.
        Placement fees landed on the nose. The correction is that the shares are now
        measured, not that the earlier picture was wrong.</p>
      </div>
      <div class="panel">
        <p class="ph">What this decides &mdash; ${esc(D.PLAN_IMPLICATION.verdict)}</p>
        <ul>
          ${D.PLAN_IMPLICATION.points.map((p) => `<li>${esc(p)}</li>`).join('')}
        </ul>
        <p class="note"><b>Careful:</b> ${esc(D.PLAN_IMPLICATION.caution)}</p>
      </div>
    </div>

    <div class="col">
      <div class="panel bad">
        <p class="ph">April, the month the ticket singles out</p>
        <div class="big">${usd(D.APRIL.pnl)} booked, ${usd(D.APRIL.settled)} collected</div>
        <p class="note">A gap of <b>${usd2(D.APRIL.gapVsSettled)}</b>, which is
        ${pct(100 * D.APRIL.shareOfResidual)} of the entire eight-month residual. April is
        not one of several puzzles; it is nearly the whole puzzle.<br><br>
        <span class="flag">checked and wrong</span> April's figure sits within
        ${usd(Math.abs(D.APRIL.gapVsAllStatuses))} of April's <i>gross attempted</i> charges,
        which invites "April was booked gross". ${esc(D.APRIL.grossTheory.why)}</p>
      </div>
      <div class="panel watch">
        <p class="ph">The residual runs both ways, which is the real clue</p>
        ${residualChart}
        <p class="note">The ledger over-records January to June by
        ${usd(D.RESIDUAL_SHAPE.overRecordedJanToJun)} and <b>under</b>-records July and
        August by ${usd(D.RESIDUAL_SHAPE.underRecordedJulToAug)}. Revenue nobody had found
        could only ever add in one direction. Timing is the only shape that does both, so
        this reads as an accrual difference rather than money hiding. That is an inference
        from the sign pattern, not a proven cause.</p>
      </div>
    </div>
  </div>

  <p class="foot"><b>Not closed, and not closeable.</b>
  ${D.STILL_UNKNOWN.map((u) => esc(u.what)).join(' &middot; ')}. Three of the four
  acceptance criteria need the report itself. A third request went out
  ${esc(D.ESCALATION.sentOn)} asking for it by ${esc(D.ESCALATION.deadlineAsked)}; it was
  written to stand alone because neither earlier request can be confirmed as delivered.
  P&amp;L is accrual, the processor is cash, so the eight-month total and the shape of the
  differences are the honest comparison, never a month-by-month tie.</p>
  `;

  return htmlDoc({ title: `${D.TICKET.code} account 4300 measured`, css: css(), body });
}

/* ── the record ────────────────────────────────────────────────────────────── */

function buildDocument() {
  const monthRows = D.MONTHS.map((mo) => {
    const m = D.MEASURED[mo];
    const r = D.PNL_4300[mo] - m.settled;
    return `<tr>
      <td class="l">${MONTH_LABEL[mo]} 2026</td>
      <td>${m.n}</td>
      <td>${usd2(m.isa)}</td>
      <td>${usd2(m.recurring)}</td>
      <td>${usd2(m.oneoff)}</td>
      <td>${usd2(m.settled)}</td>
      <td>${usd2(D.PNL_4300[mo])}</td>
      <td class="${r < 0 ? 'neg' : ''}">${r < 0 ? '-' : ''}${usd2(Math.abs(r))}</td>
    </tr>`;
  }).join('');

  const statusRows = Object.entries(D.STATUS_TOTALS)
    .filter(([, v]) => typeof v === 'number')
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `<tr><td class="l">${esc(k)}</td><td>${usd2(v)}</td></tr>`).join('');

  const body = `
  <h2>${esc(D.TICKET.code)} &mdash; ${esc(D.TICKET.title)}</h2>
  <p class="sub">${esc(D.TICKET.list)} &middot; ${esc(D.TICKET.priority)} &middot; due
  ${esc(D.TICKET.dueOn)}</p>

  <div class="panel bad">
    <p class="ph">Status</p>
    <p class="note"><b>The report has not arrived, and this ticket is not closed.</b>
    ${esc(D.RECEIPT.proof)} Last mail from either accounting address:
    ${esc(D.RECEIPT.lastMailFromEither)}, ${D.RECEIPT.daysSilent} days before this
    measurement.</p>
    <p class="note"><b>Both earlier requests are unverifiable.</b>
    ${esc(D.RECEIPT.acknowledgmentNotFound)} Neither the 27 October nor the 2 November send
    is in Ali's mailbox despite both recording him as BCC, searched including spam and
    trash. It cannot be settled now: Mandrill's searchable window is about 30 days and both
    predate it, and the identifier recorded on 27 October is an SMTP queue id, not a
    Mandrill message id, so it was never a thing that could be looked up.</p>
  </div>

  <h2>How this was measured, and the two traps in the way</h2>
  <p class="note">Source: ${esc(D.PROCESSOR_SRC)}. Ledger side: ${esc(D.PNL_SRC)}.</p>
  <ul>
    ${D.METHOD_TRAPS.map((t) => `<li><b>${esc(t.trap)}</b> ${esc(t.detail)}</li>`).join('')}
  </ul>
  <p class="note">Both were probed rather than assumed. The second one matters most: the
  first run of this measurement silently returned 10,000 of 13,063 payments, and only a
  completeness check against the reported total caught it. The figures happened to survive,
  because every missing record predated 2024, but they were not trustworthy until the union
  of a newest-first and an oldest-first pull reproduced all
  ${D.TOTALS.historyPulled.toLocaleString('en-US')}.</p>

  <h2>Account 4300 by category, January to August 2026</h2>
  <table>
    <thead><tr>
      <th class="l">Month</th><th>Charges</th><th>Placement fees</th><th>Recurring</th>
      <th>One-off</th><th>Settled cash</th><th>P&amp;L 4300</th><th>Residual</th>
    </tr></thead>
    <tbody>
      ${monthRows}
      <tr class="tot">
        <td class="l">Total</td>
        <td>${D.TOTALS.settledPayments}</td>
        <td>${usd2(D.TOTALS.isa)}</td>
        <td>${usd2(D.TOTALS.recurring)}</td>
        <td>${usd2(D.TOTALS.oneoff)}</td>
        <td>${usd2(D.TOTALS.settled)}</td>
        <td>${usd2(D.TOTALS.pnl)}</td>
        <td>${usd2(D.TOTALS.residual)}</td>
      </tr>
    </tbody>
  </table>
  <p class="note">Placement fees are ${pct(D.TOTALS.isaPctOfSettled)} of settled cash and
  ${pct((100 * D.TOTALS.isa) / D.TOTALS.pnl)} of the booked account. The residual is
  ${pct(D.TOTALS.residualPctOfPnl)} of the booked account. Recurring and one-off separate by
  collection mechanism, not product: a one-off charge could be an enrollment down payment or
  a subscriber catching up, and only the memo column decides which.</p>

  <h2>Every processor state in the window</h2>
  <table>
    <thead><tr><th class="l">State</th><th>Eight-month total</th></tr></thead>
    <tbody>${statusRows}</tbody>
  </table>
  <p class="note">Returns are ${usd(D.STATUS_TOTALS.Returned)} against
  ${usd(D.STATUS_TOTALS.Settled)} collected. That is the realization problem measured
  elsewhere, visible here as the reason a scheduled-amount view of this account overstates
  cash.</p>

  <h2>April 2026</h2>
  <table>
    <tbody>
      <tr><td class="l">Booked to 4300</td><td>${usd2(D.APRIL.pnl)}</td></tr>
      <tr><td class="l">Settled cash at the processor</td><td>${usd2(D.APRIL.settled)}</td></tr>
      <tr><td class="l">Gap against settled cash</td><td>${usd2(D.APRIL.gapVsSettled)}</td></tr>
      <tr><td class="l">Every April charge, any state</td><td>${usd2(D.APRIL.allStatuses)}</td></tr>
      <tr class="tot"><td class="l">Gap against all activity</td>
        <td>${usd2(D.APRIL.gapVsAllStatuses)}</td></tr>
    </tbody>
  </table>
  <p class="note"><b>No processor state, alone or combined, accounts for April.</b> The
  question the ticket asks, cash or timing entry, cannot be answered from the processor; it
  needs the April memo. What can be said is that April carries
  ${pct(100 * D.APRIL.shareOfResidual)} of the whole eight-month residual, so it is the
  single thing the outstanding report most needs to explain.</p>
  <div class="panel watch">
    <p class="ph">A false lead, recorded so nobody follows it twice</p>
    <p class="note"><b>${esc(D.APRIL.grossTheory.claim)}</b> Verdict:
    ${esc(D.APRIL.grossTheory.verdict)}. ${esc(D.APRIL.grossTheory.why)}</p>
  </div>

  <h2>The shape of the residual</h2>
  <p class="note">Over-recorded January to June:
  ${usd2(D.RESIDUAL_SHAPE.overRecordedJanToJun)}. Under-recorded July and August:
  ${usd2(D.RESIDUAL_SHAPE.underRecordedJulToAug)}. Net:
  ${usd2(D.RESIDUAL_SHAPE.net)}. ${esc(D.RESIDUAL_SHAPE.inference)} Confidence:
  ${esc(D.RESIDUAL_SHAPE.confidence)}.</p>

  <h2>What the outstanding report still has to explain</h2>
  <ul>
    ${D.STILL_UNKNOWN.map((u) => `<li>${esc(u.what)} &mdash; needs ${esc(u.needs)}</li>`).join('')}
  </ul>

  <h2>The request, as it now stands</h2>
  <p class="note">Sent ${esc(D.ESCALATION.sentOn)} by ${esc(D.ESCALATION.channel)} to
  ${esc(D.ESCALATION.recipients)}. ${D.ESCALATION.accepted} recipients accepted,
  ${D.ESCALATION.rejected} rejected. SMTP queue id ${esc(D.ESCALATION.smtpQueueId)}
  &mdash; ${esc(D.ESCALATION.idKind)} Asked for by ${esc(D.ESCALATION.deadlineAsked)}.
  ${esc(D.ESCALATION.writtenToStandAlone)}</p>

  <h2>Limits of this artifact</h2>
  <ul>${D.LIMITS.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
  `;

  return htmlDoc({ title: `${D.TICKET.code} record`, css: css(), body });
}

module.exports = { buildVisual, buildDocument };
