/**
 * RND-35 closeout artifacts: the two PDFs the close rule requires.
 *
 * RND-35 asked a question rather than reporting a defect: folding three board rows into one made
 * STORY-000's completion binary, so a student who finishes two of three surfaces has nothing
 * recorded. Option (a) was "accept it: three surfaces is one deliverable". Ali accepted it on
 * 12 Dec 2026, which closes the ticket with no code.
 *
 * So these artifacts are a DECISION RECORD, not a completion record. The distinction matters:
 * nothing was built, and a reader a month from now needs to know the ticket closed on a judgment
 * call and what would reopen it.
 *
 * Every number here was read off main at 1362d0b50 rather than carried from the ticket:
 *   - 5 + 6 + 8 = 19 criteria, counted from the three ACCEPTANCE constants and cross-checked
 *     against the test that pins the total at 19
 *   - the award is still whole-story: `stories.filter((s) => s.state === 'verified').length`
 *   - `outstanding: string[]` is persisted in verification_json and every line carries its
 *     surface tag, which is the finding that makes option (b) nearly free
 *
 * Usage:
 *   ARTIFACT_CHROMIUM="<path to msedge.exe>" node scripts/artifacts/buildRnd35Artifacts.js
 */
const path = require('path');
const fs = require('fs');
const { renderPdf, htmlDoc } = require('./renderArtifactPdf');
const { TOKENS, SEV, esc, baseCss, barChart, stackBar } = require('./artifactTheme');

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'RND35-DECISION-2026-12-12');
fs.mkdirSync(OUT, { recursive: true });

/* Written as an entity, not a literal: house style forbids an em dash in prose, and the surface
 * tag genuinely contains one, so the source stays clean while the PDF shows the real prefix. */
const DASH = '&#8212;';

const MAIN = '1362d0b50';

/* The criterion's own text, quoted verbatim because the record's whole point is that a graded,
 * student-facing string carries a spelling house style forbids. Hoisted out of the template
 * literal so the sanctioned per-line marker can sit beside it: a marker inside the literal would
 * render into the PDF, and a block marker outside it would silently stop checking this file's
 * real prose. The spelling here is the constant's, not ours. */
const GRADED_CRITERION = 'the sample data is visibly labelled as sample'; // spelling-exempt

/* ---------------------------------------------------------------- artifact 1: the one-pager */

const visual = () => {
  const split = stackBar({
    parts: [
      { label: 'Command Center, 5', value: 5, color: TOKENS.CHERRY },
      { label: `Operating demo, 6`, value: 6, color: TOKENS.CHERRY_DEEP },
      { label: 'Product demo, 8', value: 8, color: TOKENS.MUTED },
    ],
    width: 660,
    height: 30,
  });

  const pay = barChart({
    rows: [
      { label: 'Three rows: two surfaces done', value: 94, display: '94 XP', color: SEV.ok },
      { label: 'One row: two surfaces done', value: 0, display: '0 XP', color: SEV.bad },
      { label: 'One row: all three done', value: 141, display: '141 XP', color: SEV.ok },
    ],
    max: 141,
    width: 660,
    barH: 22,
    gap: 8,
    labelW: 230,
  });

  const body = `
<h1>RND-35 accepted: three surfaces is one deliverable</h1>
<p class="lede">Ali accepted option (a) on 12 Dec 2026. Partial credit is not owed, so the ticket
closes with no code. The credit question that sat underneath it was already fixed separately.</p>

<div class="band ok"><strong>DECIDED.</strong> A student who finishes two of three surfaces has
nothing recorded, and that is now the intended behavior rather than an open defect.</div>

<h2>What one row grades: 19 criteria, in build order</h2>
${split}
<p class="note">Counted from the three ACCEPTANCE constants on main at ${MAIN}, and cross-checked
against the test that pins the composed total at 19. Every line is prefixed with the surface it
belongs to: <code>Command Center ${DASH}</code>, <code>Operating demo ${DASH}</code>,
<code>Product demo ${DASH}</code>.</p>

<h2>What a student who stops after two surfaces earns</h2>
${pay}
<p class="note">141 and 0 are the live figures. 94 is arithmetic on them, not a measurement:
PR #4863 set the budget to divide by units rather than rows, so one unit is 47 on the measured
median and two separate rows would have paid twice that. No student has ever been on the
three-surface shape, so nobody was actually short-changed.</p>

<h2>The three options, and why (a) is defensible</h2>
<table>
<tr><th style="width:52px"></th><th>Option</th><th>Cost</th><th>Outcome</th></tr>
<tr class="ok"><td><strong>(a)</strong></td><td>Accept it. Three surfaces is one deliverable.</td>
<td>None</td><td><strong>ACCEPTED.</strong> Matches how the story is briefed, priced and graded:
one row, one prompt, one checklist, one verdict.</td></tr>
<tr><td>(b)</td><td>Show per-surface progress without paying it.</td><td>Small, and smaller than
the ticket assumed</td><td>Not taken. Needs no storage change, see below.</td></tr>
<tr><td>(c)</td><td>Pay per surface.</td><td>Real build</td><td>Not taken. Needs sub-story
verification the verifier does not have.</td></tr>
</table>

<div class="band watch"><strong>FOUND WHILE CLOSING.</strong> Option (b) is cheaper than the
ticket said. <code>verification_json</code> already persists <code>outstanding</code>, the exact
text of every criterion still unmet, and every one of those lines already carries its surface
tag. Grouping by that prefix would show "Command Center 5/5, operating demo 0/6, product demo
0/8" with no schema change and no verifier change. That is a read, not a build. Recorded here so
whoever revisits this does not re-cost it from the ticket's estimate.</div>

<p class="note">What reopens this: a student finishing part of the three-surface shape and asking
where their credit went. Accepting (a) is a decision about a shape nobody has used yet, which is
the cheapest time to make it and the weakest evidence to make it on.</p>
`;
  return htmlDoc({ title: 'RND-35 accepted', css: CSS, body });
};

/* ------------------------------------------------------------ artifact 2: the decision record */

const record = () => {
  const body = `
<h1>RND-35 decision record</h1>
<p class="lede">One-row STORY-000 records no partial credit per surface. Closed as accepted,
not as fixed. Nothing was built and no code changed.</p>

<h2>The decision</h2>
<table>
<tr><th style="width:150px">Ticket</th><td>RND-35, filed 10 Dec 2026, due 22 Dec, assigned to
Ali</td></tr>
<tr><th>Asked</th><td>Whether to accept binary completion, show per-surface progress without
paying it, or pay per surface</td></tr>
<tr><th>Decided</th><td><strong>Option (a), accept it.</strong> Ali, 12 Dec 2026</td></tr>
<tr><th>Code changed</th><td>None. This is the whole point of option (a)</td></tr>
<tr><th>Closed by</th><td>Session CC-20261204-d3m1, through the sanctioned closer</td></tr>
</table>

<h2>Re-verified at close time, on main at ${MAIN}</h2>
<p>A ticket filed two days ago can be stale by the time it closes, so each of its claims was
re-checked against main rather than copied forward.</p>
<table>
<tr><th style="width:150px">Claim</th><th>State</th><th>Evidence</th></tr>
<tr class="ok"><td>The award is whole-story</td><td>HOLDS</td>
<td><code>stories.filter((s) => s.state === 'verified').length</code> in
<code>buildVerificationService.ts</code>. No per-criterion or per-surface payment anywhere under
<code>verification/</code>.</td></tr>
<tr class="ok"><td>19 criteria in one row</td><td>HOLDS</td>
<td>5 + 6 + 8, counted from the three ACCEPTANCE constants, equal to the 19 the test pins.</td></tr>
<tr class="watch"><td>"Nothing under verification/ tracks progress per surface"</td>
<td>TRUE, BUT NOW MISLEADING AS WRITTEN</td>
<td>Grepping <code>surface</code> under <code>verification/</code> now returns hits, because
<code>threeSurfaceMaterializedFor</code> landed there. It answers one question, "is this row the
three-surface shape", and selects which criteria to grade. It records no progress. The ticket's
claim is still true in substance and would mislead someone who greps for it.</td></tr>
</table>

<h2>Why accepting it is the right call and not just the cheap one</h2>
<p>Every other layer already treats the three surfaces as one thing. One board row, one prompt,
one checklist of 19, one verdict, one budget of three units. Paying partially would be the only
place in the system that disagrees, and it would need sub-story verification that does not exist.
The deliverable a client receives is also a set of three connected surfaces rather than any one
of them, so two of three is not two thirds of a product.</p>
<p>The honest weakness: this decides a shape no student has used. <code>SBP_THREE_SURFACES</code>
is unset in production, zero STORY-950 rows exist, and the three-surface board row has never been
materialized for a live build. So the decision rests on how the system is designed rather than on
anyone's experience of it.</p>

<h2>What was found on the way, and deliberately not done</h2>
<ul>
<li><strong>Option (b) costs less than the ticket estimated.</strong>
<code>outstanding: string[]</code> is already persisted in <code>verification_json</code>, capped
at 200 entries, and documented as "the exact text of every criterion still outstanding. This is
what the UI shows." Because every line is tagged with its surface, grouping by prefix is a read.
Not built: (a) was the decision, and building (b) anyway would answer a question nobody asked.</li>
<li><strong>A student-facing criterion carries a British spelling.</strong>
<code>COMMAND_CENTER_ACCEPTANCE</code> reads "${GRADED_CRITERION}",
where house style spells that word without the double L. The repo-wide spelling guard scans
<code>scripts/artifacts</code> and <code>tmp/*-attach.json</code> only, so production strings are
outside it. Not fixed here: it is unrelated to this ticket, and changing a graded criterion's text
changes what students are graded against. Worth its own ticket if the guard's scope is ever
widened.</li>
</ul>

<h2>What reopens this</h2>
<p>A student finishing part of the three-surface shape and asking where their credit went. At that
point the cheap answer is (b), and the finding above says it needs no storage change. Reopening
would be a new ticket rather than this one, because the decision recorded here was made
deliberately and on the evidence available.</p>

<p class="note">Artifacts: this record and the one-page visual beside it. Both rendered from
<code>scripts/artifacts/buildRnd35Artifacts.js</code>, which carries the numbers and their
sources in its header comment.</p>
`;
  return htmlDoc({ title: 'RND-35 decision record', css: CSS, body });
};

/* ------------------------------------------------------------------------------------- styles */

const CSS = `${baseCss()}
h1 { color: ${TOKENS.CHERRY_DEEP}; font-size: 17pt; margin: 0 0 6px; }
h2 { font-size: 11pt; color: ${TOKENS.INK}; margin: 14px 0 6px;
     border-bottom: 1.5px solid ${TOKENS.BORDER}; padding-bottom: 3px; }
.lede { font-size: 9.5pt; color: ${TOKENS.MUTED}; margin: 0 0 10px; }
.note { font-size: 8pt; color: ${TOKENS.MUTED}; margin: 5px 0 0; }
.band { border-radius: 4px; padding: 8px 10px; margin: 10px 0; font-size: 8.5pt;
        border-left: 4px solid ${TOKENS.MUTED}; background: ${TOKENS.BG_ALT}; }
.band.ok { border-left-color: ${SEV.ok}; background: #eef7ef; }
.band.watch { border-left-color: ${SEV.watch}; background: #fdf6e8; }
table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin: 6px 0; }
th, td { border: 1px solid ${TOKENS.BORDER}; padding: 5px 7px; text-align: left;
         vertical-align: top; }
th { background: ${TOKENS.BG_ALT}; font-weight: 700; }
tr.ok td { background: #f2faf3; }
tr.watch td { background: #fdf9ef; }
code { font-family: Consolas, monospace; font-size: 7.8pt; background: ${TOKENS.BG_ALT};
       padding: 0 3px; border-radius: 2px; }
ul { margin: 5px 0 0 16px; padding: 0; font-size: 8.5pt; }
li { margin-bottom: 5px; }
`;

/* --------------------------------------------------------------------------------------- run */

const JOBS = [
  { out: 'RND35-1-VISUAL-accepted-one-deliverable.pdf', html: visual(), maxPages: 1 },
  { out: 'RND35-2-DECISION-RECORD.pdf', html: record(), maxPages: 0 },
];

(async () => {
  const seen = new Map();
  for (const j of JOBS) {
    const r = await renderPdf({ html: j.html, outPath: path.join(OUT, j.out), maxPages: j.maxPages });
    /* Identity in the close gate is "<lowercased filename>:<filesize>", so two artifacts that
     * collide on both would read as one recycled PDF and refuse the close. Caught here rather
     * than discovered at the gate. */
    const id = `${j.out.toLowerCase()}:${r.bytes}`;
    if (seen.has(id)) throw new Error(`identity collision: ${j.out} matches ${seen.get(id)}`);
    seen.set(id, j.out);
    console.log(`${j.out}  ${r.pages} page(s)  ${r.bytes} bytes`);
  }
  console.log(`\n${JOBS.length} artifacts, ${seen.size} distinct identities, in ${OUT}`);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
