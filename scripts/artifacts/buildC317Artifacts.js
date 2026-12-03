/**
 * Build C3.17's two PDFs: the one-page visual and the document.
 *
 *   ARTIFACT_CHROMIUM="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" \
 *     node scripts/artifacts/buildC317Artifacts.js
 *
 * Idempotent: same data in, same files out, overwritten in place.
 */
const fs = require('fs');
const path = require('path');
const D = require('./tickets/c317Data');
const R = require('./tickets/c317Render');
const { renderPdf } = require('./renderArtifactPdf');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'C3.17');

async function main() {
  const lines = D.assertEveryRateIsLabeled();
  fs.mkdirSync(OUT, { recursive: true });
  const jobs = [
    { file: 'C317_1_ONE_PAGE.pdf', html: R.buildVisual(), landscape: true, maxPages: 1, margin: '10mm' },
    { file: 'C317_2_UNIT_ECONOMICS.pdf', html: R.buildDocument(), landscape: false, maxPages: 0, margin: '15mm' },
  ];
  for (const j of jobs) {
    fs.writeFileSync(path.join(OUT, j.file.replace(/\.pdf$/, '.html')), j.html);
    const r = await renderPdf({ html: j.html, outPath: path.join(OUT, j.file),
      landscape: j.landscape, maxPages: j.maxPages, margin: j.margin });
    console.log('  ' + j.file.padEnd(28) + r.pages + ' page(s)  ' + (r.bytes / 1024).toFixed(0) + ' KB');
  }
  console.log('  cost lines labeled: ' + lines);
  console.log('  headline: ' + R.headline());
  console.log('written to ' + OUT);
}

main().catch((e) => { console.error('BUILD FAILED: ' + e.message); process.exit(1); });
