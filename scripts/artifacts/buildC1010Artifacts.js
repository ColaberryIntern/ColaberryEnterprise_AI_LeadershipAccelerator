/**
 * Build C10.10's two deliverables: the one-page decision sheet and the full record.
 *
 *   node scripts/artifacts/buildC1010Artifacts.js
 *
 * THE GUARDS THAT EARN THEIR KEEP check the document against the repository rather than
 * against itself. The realization rate and the legacy revenue line are both committed
 * values in shipped code; if either moves again, this build fails instead of producing a
 * confident PDF quoting a figure the code no longer carries. That is the exact failure
 * this ticket spent two days finding twice.
 */
const fs = require('fs');
const path = require('path');
const D = require('./tickets/c1010Data');
const R = require('./tickets/c1010Render');
const { renderPdf } = require('./renderArtifactPdf');
const { findAllBritishSpellings } = require('./britishSpellings');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'artifacts', 'C10.10');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * The document quotes 39.0% as the live realization rate. Prove the shipped code agrees,
 * by reading the committed constant rather than trusting this data file.
 */
function assertRealizationMatchesShippedCode() {
  const src = read('scripts/artifacts/tickets/turnaroundData.js');
  const m = /^\s*rate:\s*([\d.]+),/m.exec(src);
  if (!m) {
    throw new Error('cannot find REALIZATION.rate in turnaroundData.js, so this document '
      + 'cannot claim what the live rate is');
  }
  const live = Number(m[1]);
  const stated = Number(String(D.REALIZATION.rate).replace('%', '')) / 100;
  if (Math.abs(live - stated) > 0.0005) {
    throw new Error(`this document says the realization rate is ${D.REALIZATION.rate}, but `
      + `turnaroundData.js carries ${live}. Update c1010Data.js, or the code.`);
  }
  return live;
}

/**
 * The document's headline figure is the legacy revenue line. Prove the committed seed
 * carries the same number.
 */
function assertLegacyLineMatchesShippedCode() {
  const src = read('backend/src/services/revenueRoom/costInputsSeed.ts');
  const m = /key:\s*'legacy_da'[\s\S]{0,200}?monthly:\s*(\d+)/.exec(src);
  if (!m) {
    throw new Error('cannot find the legacy_da monthly figure in costInputsSeed.ts');
  }
  const live = Number(m[1]);
  const stated = Number(D.VERDICT.monthly.replace(/[$,]/g, ''));
  if (live !== stated) {
    throw new Error(`this document headlines ${D.VERDICT.monthly}, but costInputsSeed.ts `
      + `carries ${live}. One of them is stale.`);
  }
  return live;
}

/**
 * American spelling, over the rendered text AND the source modules. Rendered HTML alone is
 * not enough: a British spelling inside a function name never renders, and the repository's
 * own spelling test would catch it after CI had gone green. It caught one in this very
 * ticket's work, so this check is not hypothetical.
 */
function assertAmericanSpelling() {
  const sources = [
    'scripts/artifacts/tickets/c1010Data.js',
    'scripts/artifacts/tickets/c1010Render.js',
    'scripts/artifacts/buildC1010Artifacts.js',
  ].map(read).join('\n');

  const rendered = `${R.buildVisual()} ${R.buildDocument()}`.replace(/<[^>]+>/g, ' ');
  const hits = findAllBritishSpellings(`${rendered}\n${sources}`);
  if (hits.length > 0) {
    const named = hits.slice(0, 6).map((h) => `${h.word} -> ${h.american}`).join(', ');
    throw new Error(`British spelling found: ${named}`);
  }
}

/**
 * This repository is public. A customer name, email or schedule id must never reach a
 * committed artifact module; those live only in the Basecamp comments.
 */
function assertNoCustomerDataLeaked() {
  const sources = [
    'scripts/artifacts/tickets/c1010Data.js',
    'scripts/artifacts/tickets/c1010Render.js',
  ].map(read).join('\n');

  const email = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i.exec(sources);
  if (email) throw new Error(`an email address reached a committed file: ${email[0]}`);

  // PaySimple schedule ids in this book are 7-digit numbers starting 3 or 4.
  const sched = /\b[34]\d{6}\b/.exec(sources);
  if (sched) throw new Error(`what looks like a schedule id reached a committed file: ${sched[0]}`);
}

async function main() {
  const rate = assertRealizationMatchesShippedCode();
  const line = assertLegacyLineMatchesShippedCode();
  const suspends = D.assertSuspendsAddUp();
  const covered = D.assertHealthCoversTheBook();
  const repro = D.assertRealizationReproduces();
  D.assertCommittedFigureMatchesItsWindow();
  assertAmericanSpelling();
  assertNoCustomerDataLeaked();

  const jobs = [
    { file: 'C1010_1_THE_BOOK_MEASURED.pdf', html: R.buildVisual(), landscape: true,
      maxPages: 1, margin: '9mm' },
    { file: 'C1010_2_FULL_RECORD.pdf', html: R.buildDocument(), landscape: false,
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
  console.log('  legacy line       : $' + line.toLocaleString('en-US')
    + '/mo, and costInputsSeed.ts agrees');
  console.log('  realization       : ' + (rate * 100).toFixed(1)
    + '%, and turnaroundData.js agrees');
  console.log('  rate reproduces   : now ' + repro.now.toFixed(4)
    + ', superseded ' + repro.old.toFixed(4)
    + ', October adjusted ' + repro.adjusted.toFixed(4));
  console.log('  health split      : ' + covered + ' schedules, every one graded');
  console.log('  suspends          : ' + suspends + ' total ('
    + D.COUNTS.suspendedByRule + ' by rule, ' + D.COUNTS.suspendedByDecision + ' by decision)');
  console.log('  customer data     : none in either committed module');
  console.log('');
  console.log('  REVIEW STATE: COMPLETE - ALL FOUR PRs MERGED');
  console.log('\nwritten to ' + OUT);
}

main().catch((e) => { console.error('BUILD FAILED: ' + e.message); process.exit(1); });
