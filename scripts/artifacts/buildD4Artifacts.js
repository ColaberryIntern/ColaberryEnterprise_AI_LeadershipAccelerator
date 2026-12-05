/**
 * Build D4's one-page visual and its verification document (demo-design ladder, todo 10577056151).
 *
 *   node scripts/artifacts/buildD4Artifacts.js
 *
 * Output: docs/artifacts/D4 (gitignored - the repo is public and artifacts never land in it).
 */
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const R = require('./tickets/d4Render');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'D4');

async function main() {
  const v = await renderPdf({ html: R.buildVisual(), outPath: path.join(OUT, 'D4_VISUAL_1PAGE.pdf'), landscape: true, maxPages: 1, margin: '8mm' });
  const d = await renderPdf({ html: R.buildDocument(), outPath: path.join(OUT, 'D4_VERIFICATION_RECORD.pdf'), margin: '15mm' });
  console.log(`visual  ${v.pages} page(s) (limit 1)  ${(v.bytes / 1024).toFixed(0)} KB`);
  console.log(`doc     ${d.pages} page(s)            ${(d.bytes / 1024).toFixed(0)} KB`);
}

main().catch((e) => { console.error('BUILD FAILED: ' + e.message); process.exit(1); });
