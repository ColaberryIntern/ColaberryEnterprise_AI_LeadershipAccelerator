/**
 * Build the AF12.22 builder-evidence artifacts and the attach spec for them.
 *
 *   node scripts/artifacts/buildAf1222Evidence.js            render + preview-check + spec
 *
 * Two PDFs: the one-page visual carrying the mapping, and the document carrying both emails
 * verbatim. Distinct bytes are checked here rather than left to the close gate.
 *
 * Output: docs/artifacts/AF1222-EVIDENCE-2026-11-29 (gitignored; the repo is public).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const { previewPage } = require('./previewArtifactPage');
const R = require('./tickets/af1222EvidenceRender');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'AF1222-EVIDENCE-2026-11-29');
const REMOTE = '/tmp/af1222evidence';
const SLUG = 'AF1222_BUILDER_EVIDENCE';
const TICKET_ID = 10554173061;
const FOLDER = '08 - Rollout, Evidence and Kickoff';

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const ascii = (s) => s
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  .replace(/[–—]/g, '-').replace(/·/g, '-')
  .replace(/[^\x00-\x7F]/g, '');

const COMMENT = ascii([
  'ASKED AND DELIVERED. This ticket says the instruction a builder reads does not name the '
  + 'artifact the grader will look for. Delivered: a builder asked exactly that question, '
  + 'unprompted, before starting work, and her two emails are attached.',
  '',
  'TAKEAWAY. On 28 Nov 2026 Sarbjit Kaur sent her accountable manager ten questions across two '
  + 'emails, on a Saturday, and held her Reddit findings provisional while she waited. Two of the '
  + 'ten are this ticket word for word: "Does the local research register count as the required '
  + 'outcome for this exercise?" and "Should the research findings remain in the private working '
  + 'folder, or is a sanitized summary also expected?"',
  '',
  'THE OTHER EIGHT ARE NOT OURS, and the artifact says so. Keywords, buyer definition, forum '
  + 'list, signal criteria and research size are domain judgment and are correctly addressed to '
  + 'her manager. One, whether signed-in browsing is permitted, has no named owner at all.',
  '',
  'THE SEQUENCE IS THE SHARP PART. She answered step 0.1 by email on 28 Nov and it cannot be '
  + 'credited. She is working step 1 today on a rung her board reads as not_started. And she is '
  + 'asking where to put the result because nothing has told her. Measured on her marketing '
  + 'board: L0-CHOOSE in_progress with no credit, every other rung not_started.',
  '',
  'WHAT THE GRADER WOULD ACTUALLY NEED, read from the verifier on origin/main: a tick in '
  + '.colaberry/progress.json in HER repository, plus a commit in that repository naming '
  + 'marketing.CAP.<capability>.L1-BY-HAND and changing a file. She has been told neither.',
  '',
  'THIS CHANGES NOTHING ON ITS OWN. No decision is recorded here and nothing has been answered to '
  + 'her. Whether an emailed answer counts, and whether the instructions change or a second '
  + 'evidence channel gets built, are both still open.',
  '',
  'Two PDFs are attached: the one-page visual first, then the evidence document.',
].join('\n'));

async function main() {
  const visualPath = path.join(OUT, `${SLUG}_1PAGE.pdf`);
  const docPath = path.join(OUT, `${SLUG}_DOCUMENT.pdf`);

  const pre = await previewPage({
    html: R.buildVisual(),
    outPath: path.join(OUT, 'previews', `${SLUG}_1PAGE.png`),
    landscape: true,
    marginMm: 9,
  });
  console.log(`preview: fits=${pre.fits} ${pre.fillPct !== undefined ? `${pre.fillPct}% full` : ''} `
    + `overflow=${(pre.overflows || []).length}`);
  for (const o of pre.overflows || []) console.log(`  OVERFLOW ${JSON.stringify(o)}`);
  if (!pre.fits || (pre.overflows || []).length) throw new Error('one-pager does not fit cleanly');

  const v = await renderPdf({
    html: R.buildVisual(), outPath: visualPath, landscape: true, maxPages: 1, margin: '9mm',
  });
  const d = await renderPdf({ html: R.buildDocument(), outPath: docPath, margin: '15mm' });

  const hv = sha(visualPath);
  const hd = sha(docPath);
  if (hv === hd) throw new Error('the two PDFs have identical bytes');
  console.log(`visual ${v.pages}p ${(v.bytes / 1024).toFixed(0)}KB ${hv.slice(0, 8)}`);
  console.log(`document ${d.pages}p ${(d.bytes / 1024).toFixed(0)}KB ${hd.slice(0, 8)}`);

  const specDir = path.join(OUT, 'specs');
  fs.mkdirSync(specDir, { recursive: true });
  const spec = {
    ticketId: TICKET_ID,
    folderTitle: FOLDER,
    posts: [
      {
        file: `${REMOTE}/${SLUG}_1PAGE.pdf`,
        filename: `${SLUG}_1PAGE.pdf`,
        caption: ascii('AF12.22 one-page visual: a builder asked, unprompted, the question this '
          + 'ticket says we never answer'),
        comment: COMMENT,
      },
      {
        file: `${REMOTE}/${SLUG}_DOCUMENT.pdf`,
        filename: `${SLUG}_DOCUMENT.pdf`,
        caption: ascii('AF12.22 evidence document: both emails verbatim, with the mapping'),
        comment: '',
      },
    ],
  };
  fs.writeFileSync(path.join(specDir, `${SLUG}-attach.json`), JSON.stringify(spec, null, 2));
  console.log(`\nwritten to ${OUT}`);
}

main().catch((e) => { console.error('BUILD FAILED: ' + e.message); process.exit(1); });
