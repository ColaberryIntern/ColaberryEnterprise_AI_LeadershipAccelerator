/**
 * Build the AF12.27 closeout artifacts: nine one-page visuals, and the twelve attach specs that
 * put two of them on each finished ticket.
 *
 *   node scripts/artifacts/buildAf1227Closeout.js
 *
 * ## The rule this exists to satisfy, and how it is checked HERE rather than at the gate
 *
 * A Basecamp ticket closes only with at least two visual PDFs on it; the same PDF may appear at
 * most once per ticket and at most three times across one list. The close gate enforces that, but
 * discovering a violation at close time means twelve failed closes and a rebuild. So the three
 * rules are asserted in this file, against the assignment map, before anything is rendered:
 *
 *   1. every ticket gets exactly two posts
 *   2. no ticket gets the same artifact twice
 *   3. no artifact is used more than three times across the list
 *
 * Identity is filename plus byte size, because that is what the gate can see: Basecamp's
 * attachment URLs answer 404 to an API token, so bytes cannot be re-hashed after upload. Nine
 * genuinely different pages are therefore nine different filenames AND nine different sizes, and
 * the distinct-size check below exists to catch the case where two pages accidentally render
 * identically.
 *
 * Output: docs/artifacts/AF1227-CLOSEOUT-2026-12-01 (gitignored; this repo is public).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { renderPdf } = require('./renderArtifactPdf');
const { PAGES } = require('./tickets/af1227CloseoutRender');
const D = require('./tickets/af1227CloseoutData');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'AF1227-CLOSEOUT-2026-12-01');
/** Where the PDFs will sit when the attach script reads them. This is a path INSIDE the backend
 *  container, not on the host: the files are docker cp'd in, and a spec written against the host
 *  path fails with "missing file" after the ticket has already been verified. */
const REMOTE = process.env.REMOTE_DIR || '/app/af1227closeout';
const FOLDER = process.env.FOLDER_TITLE || '08 - Rollout, Evidence and Kickoff';

/** Each ticket's two artifacts, chosen so both are actually ABOUT that ticket. */
const ASSIGN = {
  T0: ['LADDER_STATE', 'L0_BLOCKER'],
  T1: ['FIVE_COPIES', 'TEST_EVIDENCE'],
  T2: ['FIVE_COPIES', 'BUILDER_JOIN'],
  T3: ['TEST_EVIDENCE', 'TWO_DOMAINS'],
  T4: ['NOT_ESTABLISHED', 'LADDER_STATE'],
  T5: ['SHIPPING_LADDER', 'THREE_DECISIONS'],
  T6: ['SHIPPING_LADDER', 'TEST_EVIDENCE'],
  T7: ['SHIPPING_LADDER', 'THREE_DECISIONS'],
  T8: ['NOT_ESTABLISHED', 'TWO_DOMAINS'],
  T9: ['BUILDER_JOIN', 'L0_BLOCKER'],
  T10: ['BUILDER_JOIN', 'LADDER_STATE'],
  T11: ['NOT_ESTABLISHED', 'L0_BLOCKER'],
  // T13 gets two pages written FOR it: the seed landing, and the defect found while landing it.
  // Reusing a page from T0-T11 would have fitted the rule and told its reader nothing.
  T13: ['SEED_RESULT', 'COUNTER_BUG'],
};

/** Ticket ids, and a title fragment each so the attach script refuses the wrong ticket. */
const TICKETS = {
  T0: [10563443872, 'Ticket ladder in Basecamp'],
  T1: [10563443893, 'tsc --noEmit clean'],
  T2: [10563443912, 'Frontend surface checked'],
  T3: [10563443946, 'Backend suites green'],
  T4: [10563443985, 'Session log written'],
  T5: [10563444028, 'One commit, one PR'],
  T6: [10563444052, 'CI green on the PR'],
  T7: [10563444073, 'MERGE'],
  T8: [10563444086, 'One deploy'],
  T9: [10563444103, 'Production step 1'],
  T10: [10563444129, 'Production step 2'],
  T11: [10563444139, 'Production verification'],
  T13: [10563534606, 'nothing seeds the L0-CHOOSE candidate list'],
};

/** One line per ticket, used as the comment body above the two attachments. ASCII only: this
 *  route has mangled UTF-8 before, and Basecamp survives ASCII without surprises. */
const SUMMARY = {
  T0: 'The ladder was built before any code, 14 tickets, each with the evidence it would need. '
    + 'Twelve are closing now. T12 and T13 stay open and the first attachment says why.',
  T1: 'Both stacks typecheck clean. Worth knowing WHY that was not the whole gate: the section '
    + 'lists are written down in five places and a typecheck only catches two of them.',
  T2: 'The frontend surface for the two new roles: the role dropdown and the section labels. A '
    + 'section with no label entry renders as a bare key, which is why that copy is not optional.',
  T3: 'The backend tier ran 3,612 suites and failed exactly one, which was mine and is fixed. '
    + 'The authority here is the CI run, not a local run, because local is missing packages.',
  T4: 'The session record is in docs/sessions because PROGRESS.md is sealed. The second '
    + 'attachment is the part a session log usually leaves out: what this release does NOT do.',
  T5: 'One commit, one PR, as asked. It became two (4605 then 4608) because production proved '
    + 'the manager id was still being read from the wrong place, which needed its own fix.',
  T6: 'All six required checks green. The red Integration tier is not a required check and '
    + 'fails on the same pre-existing suite on every open PR, including ones touching nothing near it.',
  T7: 'Merged, verified with gh pr view rather than assumed. Both PRs are in main.',
  T8: 'One deploy, registry mode. Proven by the database and not the deploy command: the role '
    + 'constraint is dropped and re-added every boot, so its text is the receipt that the image is new.',
  T9: 'Roles, org members and elevations. The correction worth recording: Vivek DOES have an org '
    + 'member row. An earlier reading said he did not, from a listing truncated at 33 of 38.',
  T10: 'Both story ladders exist, 28 and 29 stories, opening on the same first turn as the other '
    + 'seven builders. The first attachment explains the string match all of that hangs on.',
  T11: 'Verified in production, including a positive control on an untouched builder, because a '
    + 'check that passes for every input proves nothing. Eight queries, all pass.',
  T13: 'CLOSING. The candidate table went from 0 to 48 rows, four per domain across all twelve, '
    + 'and Harpreet, Megan and the other seven can now finish their first rung. Reachability was '
    + 'proved by calling the real product functions in the production container rather than by '
    + 'a hand-written query, with a negative control that correctly returns nothing. Running the '
    + 'seeder twice left the count at 48. One defect came out of the run and is in PR 4615: the '
    + 'script wrote all 48 rows and reported writing none. The DATA was always right.',
};

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** Assert the three close-gate rules against the map, before rendering anything. */
function checkAssignment() {
  const uses = {};
  for (const [code, picks] of Object.entries(ASSIGN)) {
    if (picks.length !== 2) throw new Error(`${code}: expected 2 artifacts, got ${picks.length}`);
    if (new Set(picks).size !== 2) throw new Error(`${code}: the same artifact twice`);
    for (const p of picks) {
      if (!PAGES[p]) throw new Error(`${code}: unknown artifact ${p}`);
      uses[p] = (uses[p] || 0) + 1;
    }
  }
  const over = Object.entries(uses).filter(([, n]) => n > 3);
  if (over.length) {
    throw new Error(`used more than 3 times across the list: ${over.map(([k, n]) => `${k}=${n}`).join(', ')}`);
  }
  const unused = Object.keys(PAGES).filter((k) => !uses[k]);
  if (unused.length) throw new Error(`rendered but never attached: ${unused.join(', ')}`);
  return uses;
}

async function main() {
  const uses = checkAssignment();
  fs.mkdirSync(OUT, { recursive: true });

  // Render every page, enforcing one page each by MEASURING the output.
  const built = {};
  for (const [key, page] of Object.entries(PAGES)) {
    const file = path.join(OUT, `AF1227_${key}.pdf`);
    const { pages } = await renderPdf({
      html: page.build(), outPath: file, landscape: true, maxPages: 1, margin: '9mm',
    });
    const size = fs.statSync(file).size;
    built[key] = { file, filename: path.basename(file), size, pages, sha: sha(file) };
    console.log(`${key.padEnd(17)} ${pages} page  ${String(size).padStart(7)} bytes  used ${uses[key]}x`);
  }

  // Distinct bytes AND distinct sizes. Size is what the close gate can actually compare, so two
  // pages that happened to render to the same byte count would read as one recycled artifact.
  const sizes = new Map();
  for (const [k, b] of Object.entries(built)) {
    if (sizes.has(b.size)) throw new Error(`${k} and ${sizes.get(b.size)} are the same byte size`);
    sizes.set(b.size, k);
  }
  const shas = new Set(Object.values(built).map((b) => b.sha));
  if (shas.size !== Object.keys(built).length) throw new Error('two artifacts have identical bytes');
  console.log(`\n${shas.size} artifacts, all distinct by sha256 and by byte size`);

  // One spec per ticket.
  const specDir = path.join(OUT, 'specs');
  fs.mkdirSync(specDir, { recursive: true });
  for (const [code, picks] of Object.entries(ASSIGN)) {
    const [ticketId, titleContains] = TICKETS[code];
    const spec = {
      ticketId,
      ticketTitleContains: titleContains,
      folderTitle: FOLDER,
      posts: picks.map((k, i) => ({
        file: `${REMOTE}/${built[k].filename}`,
        filename: built[k].filename,
        caption: PAGES[k].title,
        comment: i === 0
          ? `${code} closing. ${SUMMARY[code]}\n\nVisual 1 of 2: ${PAGES[k].title}.`
          : `Visual 2 of 2: ${PAGES[k].title}.`,
      })),
    };
    fs.writeFileSync(path.join(specDir, `${code}.json`), `${JSON.stringify(spec, null, 2)}\n`);
  }

  fs.writeFileSync(path.join(OUT, 'MANIFEST.json'), `${JSON.stringify({
    session: D.SESSION, list: D.LIST_URL, folder: FOLDER, remote: REMOTE,
    artifacts: built, assignment: ASSIGN, uses,
  }, null, 2)}\n`);

  // Computed, not written out. It said "12" while writing 13 the moment T13 was added, which is
  // the same class of lie as the seeder's write counter: a number printed from intent, not measured.
  console.log(`\n${Object.keys(ASSIGN).length} specs written to ${specDir}`);
  console.log(`Use counts: ${Object.entries(uses).map(([k, n]) => `${k}=${n}`).join(' ')}`);
}

main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
