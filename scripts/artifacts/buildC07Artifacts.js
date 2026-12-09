/**
 * Build C0.7's two deliverables: the one-page decision sheet and the full record.
 *
 *   node scripts/artifacts/buildC07Artifacts.js
 *
 * THE GUARDS THAT EARN THEIR KEEP read the repository, not this ticket's own data file.
 * Three figures these PDFs quote are committed values in shipped code: the monthly P&L for
 * account 4300, the traceable placement-fee total, and the fact that 4300 is still carried
 * as unreconciled and still listed as an open measurement. If any of those move, this build
 * fails rather than printing a confident PDF that disagrees with the code.
 *
 * The last guard is the important one. This ticket's execution prompt says the account-4300
 * entry leaves OPEN_MEASUREMENTS "only when the composition is actually known". It is not
 * known: an $16,853 residual still needs the ledger. So if someone removes that entry while
 * this artifact still says the ticket is open, the two have contradicted each other and the
 * build stops.
 */
const fs = require('fs');
const path = require('path');
const D = require('./tickets/c07Data');
const R = require('./tickets/c07Render');
const { renderPdf } = require('./renderArtifactPdf');
const { findAllBritishSpellings } = require('./britishSpellings');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'artifacts', 'C0.7');
const TURNAROUND = 'scripts/artifacts/tickets/turnaroundData.js';

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * These PDFs print the P&L's own monthly 4300 figures. Prove the shipped model carries the
 * same eight numbers, read out of the committed array rather than taken on trust.
 */
function assertPnlMatchesShippedCode() {
  const src = read(TURNAROUND);
  const m = /acct4300:\s*\[([^\]]+)\]/.exec(src);
  if (!m) {
    throw new Error(`cannot find PNL.acct4300 in ${TURNAROUND}, so these PDFs cannot claim `
      + 'what the P&L says about account 4300');
  }
  const live = m[1].split(',').map((s) => Number(s.trim()));
  const mine = D.MONTHS.map((mo) => D.PNL_4300[mo]);
  if (live.length !== mine.length) {
    throw new Error(`turnaroundData carries ${live.length} months for 4300, this artifact `
      + `carries ${mine.length}`);
  }
  for (let i = 0; i < mine.length; i++) {
    if (live[i] !== mine[i]) {
      throw new Error(`account 4300, month ${D.MONTHS[i]}: shipped code says ${live[i]}, `
        + `this artifact says ${mine[i]}. One of them is stale.`);
    }
  }
  return live.reduce((a, b) => a + b, 0);
}

/**
 * The placement-fee total is the one category measured by name rather than by mechanism,
 * and it is already committed. The measurement reproducing it to the cent is the strongest
 * evidence that the processor pull was scoped correctly, so it must keep agreeing.
 */
function assertPlacementFeesMatchShippedCode() {
  const src = read(TURNAROUND);
  const m = /traceablePlacementFees:\s*([\d.]+)/.exec(src);
  if (!m) throw new Error(`cannot find traceablePlacementFees in ${TURNAROUND}`);
  const live = Number(m[1]);
  if (Math.abs(live - D.TOTALS.isa) > 0.01) {
    throw new Error(`shipped code says traceable placement fees are ${live}, this `
      + `measurement found ${D.TOTALS.isa}. The processor pull may be mis-scoped.`);
  }
  return live;
}

/**
 * The account must still be carried as unreconciled, and still listed as unmeasured,
 * because this artifact bounds the unknown without eliminating it.
 */
function assertAccountIsStillOpenInShippedCode() {
  const src = read(TURNAROUND);
  if (!/reconciles:\s*false/.test(src)) {
    throw new Error('turnaroundData no longer carries ACCOUNT_4300.reconciles = false, but '
      + 'this artifact still reports an unexplained residual. Reconcile them.');
  }
  if (!/The composition of P&L account 4300/.test(src)) {
    throw new Error('account 4300 left OPEN_MEASUREMENTS while this artifact still says '
      + `${D.STILL_UNKNOWN.length} things need the ledger. The ticket's execution prompt `
      + 'allows that entry to go only when the composition is actually known.');
  }
  return true;
}

/**
 * The decision panel cites the placement-fee run-off to argue the account is not a
 * receivable winding down. That figure lives in another module and was re-based on
 * 2026-12-08 when the realization rate moved, so quote it only while the code still says it.
 */
function assertIsaRunoffMatchesShippedCode() {
  const src = read(TURNAROUND);
  const m = /realisticRemaining:\s*(\d+)/.exec(src);
  if (!m) throw new Error(`cannot find ISA_RUNOFF.realisticRemaining in ${TURNAROUND}`);
  const live = Number(m[1]);
  if (live !== D.PLAN_IMPLICATION.isaRunoffRealisticRemaining) {
    throw new Error(`the decision panel says the placement run-off has `
      + `$${D.PLAN_IMPLICATION.isaRunoffRealisticRemaining} left, shipped code says $${live}`);
  }
  const z = /zeroBy:\s*'([^']+)'/.exec(src);
  if (!z || z[1] !== D.PLAN_IMPLICATION.isaRunoffZeroBy) {
    throw new Error(`the decision panel says the run-off is zero by `
      + `${D.PLAN_IMPLICATION.isaRunoffZeroBy}, shipped code says ${z ? z[1] : 'nothing'}`);
  }
  return live;
}

function assertAmericanSpelling() {
  const sources = [
    'scripts/artifacts/tickets/c07Data.js',
    'scripts/artifacts/tickets/c07Render.js',
    'scripts/artifacts/buildC07Artifacts.js',
  ].map(read).join('\n');

  const rendered = `${R.buildVisual()} ${R.buildDocument()}`.replace(/<[^>]+>/g, ' ');
  const hits = findAllBritishSpellings(`${rendered}\n${sources}`);
  if (hits.length > 0) {
    const named = hits.slice(0, 6).map((h) => `${h.word} -> ${h.american}`).join(', ');
    throw new Error(`British spelling found: ${named}`);
  }
}

/**
 * This repository is public. No customer name, email or schedule id may reach a committed
 * artifact module; per-payer detail belongs in the Basecamp comment only.
 */
function assertNoCustomerDataLeaked() {
  const sources = [
    'scripts/artifacts/tickets/c07Data.js',
    'scripts/artifacts/tickets/c07Render.js',
  ].map(read).join('\n');

  const email = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i.exec(sources);
  if (email) throw new Error(`an email address reached a committed file: ${email[0]}`);

  // Basecamp account and bucket ids are public constants used across this repository and
  // collide with the schedule-id shape below (the account id 3945211 is seven digits
  // starting with 3). Drop Basecamp URLs before the scan so the schedule-id check stays
  // strict instead of being loosened to accommodate them.
  const scannable = sources.replace(/https:\/\/app\.basecamp\.com\/[\w/.-]*/g, '<bc-url>');

  // PaySimple schedule ids in this book are 7-digit numbers starting 3 or 4.
  const sched = /\b[34]\d{6}\b/.exec(scannable);
  if (sched) throw new Error(`what looks like a schedule id reached a committed file: ${sched[0]}`);

  // The four placement payers are named in turnaroundData.js and must not be repeated here.
  const names = /\b(Fikru|Cheklie|Sharita|Wright|Osarumwense|Aghimien)\b/i.exec(sources);
  if (names) throw new Error(`a customer name reached a committed C0.7 file: ${names[0]}`);
}

async function main() {
  const pnlTotal = assertPnlMatchesShippedCode();
  const isa = assertPlacementFeesMatchShippedCode();
  assertAccountIsStillOpenInShippedCode();
  const runoff = assertIsaRunoffMatchesShippedCode();
  const months = D.assertMonthsAddUp();
  D.assertTotalsReproduce();
  const sides = D.assertResidualIsASubtraction();
  D.assertResidualIsTwoSided();
  const aprShare = D.assertAprilIsTheResidual();
  D.assertSettledIsTheBiggestState();
  const unknowns = D.assertTicketStaysOpen();
  assertAmericanSpelling();
  assertNoCustomerDataLeaked();

  fs.mkdirSync(OUT, { recursive: true });

  const jobs = [
    { file: 'C07_1_ACCOUNT_4300_MEASURED.pdf', html: R.buildVisual(), landscape: true,
      maxPages: 1, margin: '9mm' },
    { file: 'C07_2_FULL_RECORD.pdf', html: R.buildDocument(), landscape: false,
      maxPages: 0, margin: '15mm' },
  ];

  for (const j of jobs) {
    const r = await renderPdf({
      html: j.html, outPath: path.join(OUT, j.file),
      landscape: j.landscape, maxPages: j.maxPages, margin: j.margin,
    });
    console.log('  ' + j.file.padEnd(34) + r.pages + ' page(s)'
      + (j.maxPages ? ' (limit ' + j.maxPages + ')' : '') + '  '
      + (r.bytes / 1024).toFixed(0) + ' KB');
  }

  console.log('');
  console.log('  P&L 4300 total    : $' + pnlTotal.toLocaleString('en-US')
    + ', and turnaroundData.js agrees month by month');
  console.log('  placement fees    : $' + isa.toFixed(2)
    + ', measured to the cent against shipped code');
  console.log('  months add up     : ' + months + ' months, buckets sum to settled cash');
  console.log('  residual          : $' + D.TOTALS.residual.toFixed(2) + ' ('
    + D.TOTALS.residualPctOfPnl.toFixed(1) + '% of the account), two-sided: +$'
    + sides.pos.toFixed(2) + ' / $' + sides.neg.toFixed(2));
  console.log('  April share       : ' + (100 * aprShare).toFixed(1)
    + '% of the residual, and the gross theory is still disproved');
  console.log('  placement run-off : $' + runoff.toLocaleString('en-US')
    + ' realistic remaining, and turnaroundData.js agrees');
  console.log('  still unknown     : ' + unknowns + ' items, so the ticket stays open');
  console.log('  out               : ' + path.relative(ROOT, OUT));
}

main().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });
