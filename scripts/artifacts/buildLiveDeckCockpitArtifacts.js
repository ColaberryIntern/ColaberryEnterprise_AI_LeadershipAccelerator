/**
 * Build the Weekly Live deck ticket's one-page visual and its record document.
 *
 *   node scripts/artifacts/buildLiveDeckCockpitArtifacts.js
 *
 * Output: docs/artifacts/LIVE-DECK-COCKPIT (gitignored - the repo is public and artifacts
 * never land in it).
 */
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const R = require('./tickets/liveDeckCockpitRender');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'LIVE-DECK-COCKPIT');

async function main() {
  const v = await renderPdf({
    html: R.buildVisual(),
    outPath: path.join(OUT, 'LIVE_DECK_COCKPIT_1PAGE.pdf'),
    landscape: true,
    maxPages: 1,
    margin: '9mm',
  });
  const d = await renderPdf({
    html: R.buildDocument(),
    outPath: path.join(OUT, 'LIVE_DECK_COCKPIT_RECORD.pdf'),
    margin: '15mm',
  });
  console.log(`visual  ${v.pages} page(s) (limit 1)  ${(v.bytes / 1024).toFixed(0)} KB`);
  console.log(`record  ${d.pages} page(s)            ${(d.bytes / 1024).toFixed(0)} KB`);
  console.log(`\nwritten to ${OUT}`);
}

main().catch((e) => { console.error('BUILD FAILED: ' + e.message); process.exit(1); });
