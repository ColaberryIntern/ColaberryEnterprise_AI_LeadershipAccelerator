/**
 * Closeout artifacts for RND-26, RND-27, RND-28 and RND-34, the four tickets on PR #4870.
 *
 * Eight PDFs: a one-page visual then a completion record per ticket. The page limit is
 * enforced by the renderer rather than by me promising it fits, and the identities the
 * close gate uses are asserted distinct here so a collision fails at build time.
 *
 * Every figure was measured: from origin/main, from the test runs recorded in
 * docs/sessions/CC-20261204-d3m1.md, or by reading the running production container on
 * 11 and 12 December 2026. Nothing is copied from a ticket body unchecked.
 *
 * Run:  node scripts/artifacts/buildRnd26to34Artifacts.js
 */
const path = require('path');

const R = path.join(__dirname);
const { renderPdf, htmlDoc } = require(path.join(R, 'renderArtifactPdf.js'));
const { TOKENS, esc, baseCss, barChart, stackBar } = require(path.join(R, 'artifactTheme.js'));

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'RND-PR4870-CLOSEOUT-2026-12-11');
const { INK, MUTED, BORDER, BG_ALT, CHERRY, CHERRY_DEEP, SEV } = TOKENS;

const SESSION = 'CC-20261204-d3m1';
const PR = 'PR #4870';

const extraCss = `
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 12px}
.kpi{border:1px solid ${BORDER};border-top:3px solid ${CHERRY};border-radius:6px;padding:8px 9px}
.kpi .n{font-size:19px;font-weight:700;color:${INK};line-height:1.1}
.kpi .l{font-size:9px;color:${MUTED};margin-top:3px;line-height:1.3}
table.t{width:100%;border-collapse:collapse;font-size:10px;margin:6px 0 10px}
table.t th{background:${BG_ALT};text-align:left;padding:5px 7px;border:1px solid ${BORDER};font-size:9px;
  letter-spacing:.04em;text-transform:uppercase;color:${MUTED}}
table.t td{padding:5px 7px;border:1px solid ${BORDER};vertical-align:top;color:${INK}}
.ok{color:${SEV.ok};font-weight:600}
.bad{color:${SEV.bad};font-weight:600}
.watch{color:${SEV.watch};font-weight:600}
h2.sec{font-size:12px;margin:12px 0 5px;color:${CHERRY_DEEP};letter-spacing:.03em;text-transform:uppercase}
ul.tight{margin:4px 0 8px 16px;padding:0;font-size:10.5px;line-height:1.45}
ul.tight li{margin-bottom:2px}
.note{background:${BG_ALT};border-left:3px solid ${MUTED};padding:7px 9px;font-size:10px;
  color:${INK};line-height:1.45;margin:8px 0}
.decide{background:${TOKENS.CHERRY_BG};border-left:3px solid ${CHERRY};padding:8px 10px;
  font-size:10.5px;color:${INK};line-height:1.45;margin:8px 0}
.decide b{color:${CHERRY_DEEP}}
.small{font-size:9px;color:${MUTED}}
`;

function ladder(rungs) {
  const row = (r) => {
    const cls = r.state === 'yes' ? 'ok' : r.state === 'no' ? 'bad' : 'watch';
    const mark = r.state === 'yes' ? 'YES' : r.state === 'no' ? 'NO' : 'N/A';
    return `<tr><td>${esc(r.label)}</td><td class="${cls}">${mark}</td><td>${r.how}</td></tr>`;
  };
  return `<table class="t"><tr><th>Rung</th><th>Reached</th><th>Evidence</th></tr>
${rungs.map(row).join('\n')}</table>`;
}

/* ================================================================= RND-26 */

const r26Visual = htmlDoc({
  title: 'RND-26 visual: an orphaned extraction job blocked its own ZIP forever',
  css: baseCss() + extraCss,
  body: `
<h1>RND-26 &middot; two ZIPs could never be extracted again</h1>
<p class="sub">The ticket read as untidy rows. It was not. A job stuck on "running" is handed back
forever, so the upload it belongs to can never be retried. Fixed, deployed, and the eight stuck
rows are cleared.</p>

<div class="decide">
<b>Nothing is waiting on you.</b> The reap ran against production at 00:58 UTC on 12 December:
<b>8 reaped, 0 still stale</b>, confirmed by the script reading the table back after writing it.
Two of those eight had no completed sibling, so those two uploads were genuinely unrecoverable
until now.
</div>

<h2 class="sec">Why an orphan is worse than untidy</h2>
<table class="t">
  <tr><th>Step</th><th>What happens</th></tr>
  <tr><td>1. A job starts</td><td>the row is written as <code>running</code>, then the work
      continues in a floating promise</td></tr>
  <tr><td>2. The process dies</td><td>nothing ever writes <code>completed_at</code>, so the row
      stays <code>running</code> for as long as the table exists</td></tr>
  <tr><td>3. The ZIP is uploaded again</td>
      <td class="bad">the in-flight check finds that row, decides a job is already working on
      these bytes, and hands back the dead job's id</td></tr>
  <tr><td>4. Forever</td><td class="bad">the upload can never be extracted, and the screen says
      it is still running</td></tr>
</table>

<h2 class="sec">The window is measured, not guessed</h2>
${barChart({
  rows: [
    { label: '93 completed jobs, average', value: 10.4, display: '10.4s', color: SEV.ok },
    { label: 'the same 93, 99th percentile', value: 51.8, display: '51.8s', color: SEV.ok },
    { label: 'the slowest of the 93', value: 54.5, display: '54.5s', color: SEV.watch },
    { label: 'the staleness window chosen', value: 900, display: '15 min', color: CHERRY },
  ],
  max: 960,
  width: 660,
  barH: 17,
  gap: 6,
  labelW: 200,
})}
<p class="small">About sixteen times the observed worst case. The eight rows actually found were
between 219.5 and 878.7 hours old, so nothing near the boundary was at risk.</p>

<h2 class="sec">Three layers, because one would have left a gap</h2>
<ul class="tight">
  <li><b>Reap before the in-flight check.</b> The check trusts <code>running</code> to mean a
  process is working, so anything left behind is closed out first. The ordering is asserted by a
  test, not left to the order of two lines.</li>
  <li><b>A belt on the lookup itself.</b> The in-flight query also requires the row to be newer
  than the window, so if the reap ever fails the behavior degrades to "start a fresh job" rather
  than "hand back a dead one forever".</li>
  <li><b>A poll reports, it does not write.</b> A status check on a stale job answers failed with
  an explanation, and changes nothing. A read that writes is a different thing.</li>
</ul>

${ladder([
  { label: 'Built and tested', state: 'yes', how: '26 tests across two new suites' },
  { label: 'Mutation tested', state: 'yes', how: '8 of 8 caught' },
  { label: 'Merged', state: 'yes', how: `${PR}, merged 11 Dec 6:38 PM Central` },
  { label: 'Deployed', state: 'yes', how: 'reaper and sweep script both present in the live image' },
  { label: 'Production verified', state: 'yes', how: '8 reaped, 0 still stale, script exit 0' },
])}

<p class="small">Session ${SESSION}. Measured against origin/main and the running production
container.</p>
`,
});

const r26Record = htmlDoc({
  title: 'RND-26 completion record: orphaned extraction jobs',
  css: baseCss() + extraCss,
  body: `
<h1>RND-26 completion record</h1>
<p class="sub">Stop an orphaned extraction job blocking its own ZIP forever. Closed 11 December
2026, session ${SESSION}.</p>

<h2 class="sec">1. What the ticket asked, and what it turned out to be</h2>
<p>The ticket described eight <code>gov_extraction_jobs</code> rows stuck on <code>running</code>
since early December. Investigated, the severity was higher than the description:
<code>startGovExtraction</code> reuses any <code>queued</code> or <code>running</code> row for the
same bytes, so an orphan is handed back to every later upload of that ZIP. Two of the eight,
<code>58b46cf2a09b</code> and <code>ace600c7f45c</code>, had no completed sibling at all, which
means those two uploads could not be extracted again by any route available to a user.</p>

<h2 class="sec">2. Why a job is orphaned in the first place</h2>
<p><code>executeExtractionJob</code> writes <code>status: 'running'</code> and then does the work
in a floating promise. A process that dies, is redeployed, or is OOM-killed never writes
<code>completed_at</code>, and nothing else is watching. There is no heartbeat, so the row cannot
tell the difference between working and dead, and neither can the code reading it.</p>

<h2 class="sec">3. The staleness window, and where the number came from</h2>
<table class="t">
  <tr><th>Measurement</th><th>Value</th></tr>
  <tr><td>Completed jobs sampled in production</td><td>93</td></tr>
  <tr><td>Average duration</td><td>10.4 seconds</td></tr>
  <tr><td>99th percentile</td><td>51.8 seconds</td></tr>
  <tr><td>Slowest of the 93</td><td>54.5 seconds</td></tr>
  <tr><td><b>Window chosen</b></td><td><b>15 minutes, about 16x the worst case</b></td></tr>
  <tr><td>Age of the eight rows found</td><td>219.5 to 878.7 hours</td></tr>
</table>
<p>One <code>failed</code> row in the table had run for 34,257 seconds, which is why the window is
set from the completed population rather than from every row.</p>

<h2 class="sec">4. What shipped</h2>
<ul class="tight">
  <li><code>govExtractionReaper.ts</code>, which closes out unfinished rows older than the window
  with an explanatory message a user can act on, optionally scoped to one tenant and
  qualification. It logs a structured warning when it reaps and a classified error when it cannot,
  and returns 0 rather than throwing, so a failed reap degrades the caller instead of breaking it.</li>
  <li>The reap wired into <code>startGovExtraction</code> <b>before</b> the in-flight check.</li>
  <li>A <code>created_at</code> floor on the in-flight query itself, as a second line.</li>
  <li>A stale-reporting branch in <code>getGovExtractionStatus</code> that deliberately does not
  write.</li>
  <li><code>scripts/reapStaleGovExtractions.ts</code>, a one-shot sweep gated behind
  <code>--apply</code> that reads the table back after writing and exits non-zero if anything
  remains.</li>
</ul>

<h2 class="sec">5. Verification</h2>
<ul class="tight">
  <li>26 tests across two new suites. The ordering of the reap against the in-flight check is
  asserted by comparing call order, not inferred from the order of two lines, because the whole
  fix depends on which runs first.</li>
  <li>An unscoped sweep is asserted to <b>omit</b> the tenant filter rather than pass it as
  undefined, which is the difference between sweeping everything and sweeping nothing.</li>
  <li>8 mutations, 8 caught.</li>
  <li><b>Production, 12 December 2026 at 00:58 UTC:</b> dry run found 8 candidates; the apply run
  reported <code>reaped 8</code> and <code>still stale 0 (clean)</code> and exited 0. The count
  came from reading the table back after the write.</li>
</ul>

<h2 class="sec">6. What this does not establish</h2>
<ul class="tight">
  <li><b>The underlying orphaning is unfixed.</b> A job still has no heartbeat, so a dying process
  still leaves a row behind. This makes the aftermath harmless rather than preventing it.</li>
  <li><b>No automatic sweep.</b> The reap runs when someone starts an extraction for that
  qualification, and the unscoped sweep is a hand-run script. Nothing clears the table on a
  schedule.</li>
  <li><b>The two recovered uploads were not re-extracted.</b> They are now re-extractable; whether
  anyone still wants those ZIPs is a separate question.</li>
</ul>

<p class="small">PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4870
&middot; Session log: <code>docs/sessions/${SESSION}.md</code></p>
`,
});

/* ================================================================= RND-27 */

const r27Visual = htmlDoc({
  title: 'RND-27 visual: the businesses block was returning nothing',
  css: baseCss() + extraCss,
  body: `
<h1>RND-27 &middot; a column that exists, reported missing</h1>
<p class="sub">The People panel's businesses block has been returning nothing and logging a
missing-column error for a column that exists and is indexed. One word in the query list fixed it.
Deployed, and the error has not recurred.</p>

<div class="decide">
<b>Nothing is waiting on you.</b> The cause is a Sequelize behavior worth knowing, because the
codebase has three more queries one step away from it. The sweep found them and two were hardened
or documented; <b>26 files were NOT touched</b>, because the first scan's hits were mostly regex
artifacts rather than real cases.
</div>

<h2 class="sec">What actually happened</h2>
<table class="t">
  <tr><th>Step</th><th>Detail</th></tr>
  <tr><td>The query</td><td>select four columns, order by <code>created_at</code>, with a
      <code>limit</code> and a hasMany <code>include</code></td></tr>
  <tr><td>What Sequelize does</td><td><code>limit</code> beside a hasMany <code>include</code>
      wraps the parent in a subquery, and that subquery's select list is <b>exactly</b>
      <code>attributes</code></td></tr>
  <tr><td>The result</td><td class="bad">ordering by a column the subquery omits, so Postgres
      rejects the whole statement: <code>column Sponsor.created_at does not exist</code></td></tr>
  <tr><td>Why nobody noticed</td><td class="bad">a guard swallowed the error and the panel
      returned an empty list, so it looked like a tenant with no businesses</td></tr>
  <tr><td>The fix</td><td class="ok">select <code>created_at</code>. Ordering by a column is not
      enough; it has to be in the list</td></tr>
</table>

<h2 class="sec">The sweep, and why 26 files were left alone</h2>
${stackBar({
  parts: [
    { label: '23 regex artifacts', value: 23, color: MUTED },
    { label: '2 safe or documented', value: 2, color: SEV.watch },
    { label: '1 live defect', value: 1, color: SEV.bad },
  ],
  width: 660,
  height: 26,
})}
<p class="small">The first scan returned 26 hits. Spot-checking two showed the
<code>attributes</code> belonged to the <b>include</b> while the parent selected everything, so
the pattern was wrong rather than the code. Rewritten to strip include spans by matching brackets,
it returned three candidates: one live defect, one query that documents the same shape
deliberately and has no subquery, and one that was two queries inside a single Promise.all. The
cohort query beside the defect was hardened anyway, because it is safe today only for the absence
of an include.</p>

${ladder([
  { label: 'Built and tested', state: 'yes', how: '12 tests on the suite, 3 of them new' },
  { label: 'Mutation tested', state: 'yes', how: '4 of 4 caught' },
  { label: 'Merged', state: 'yes', how: `${PR}, merged 11 Dec 6:38 PM Central` },
  { label: 'Deployed', state: 'yes', how: 'the live query selects the column it orders by' },
  { label: 'Production verified', state: 'watch', how: 'zero missing-column errors since the deploy, in a 12-minute window' },
])}
<p class="small">The last rung is amber on purpose. Twelve minutes of clean logs is the absence of
an error, not proof the panel was loaded. The next person to open it settles that.</p>

<p class="small">Session ${SESSION}.</p>
`,
});

const r27Record = htmlDoc({
  title: 'RND-27 completion record: order only by columns you select',
  css: baseCss() + extraCss,
  body: `
<h1>RND-27 completion record</h1>
<p class="sub">The People panel's businesses block silently returned nothing. Closed 11 December
2026, session ${SESSION}.</p>

<h2 class="sec">1. The defect</h2>
<p>The sponsor query selected <code>id</code> and <code>company_name</code>, ordered by
<code>created_at</code>, and carried both a <code>limit</code> and a hasMany <code>include</code>
for seats. Sequelize responds to that combination by wrapping the parent table in a subquery whose
select list is exactly the <code>attributes</code> array. The outer <code>ORDER BY</code> then
references a column the subquery never produced, and Postgres rejects the statement with
<code>column Sponsor.created_at does not exist</code>. The column exists on the table and is
indexed; it simply was not selected.</p>
<p>A surrounding guard caught the error and returned an empty list, so the panel displayed a tenant
with no businesses rather than an error. That is the worse half of the defect: a loud failure would
have been fixed in a day.</p>

<h2 class="sec">2. What shipped</h2>
<ul class="tight">
  <li><code>created_at</code> added to the sponsor query's <code>attributes</code>, with a comment
  explaining the subquery mechanism so the next person does not remove it as unused.</li>
  <li>The cohort query beside it hardened the same way. It is safe today only because it has no
  <code>include</code> to force a subquery, so adding one would have reintroduced the identical
  failure. Selecting the column now costs nothing and removes the trap.</li>
</ul>

<h2 class="sec">3. The sweep across the backend</h2>
<p>A first scan for the pattern returned 26 hits. Two were spot-checked and both were false: the
<code>attributes</code> belonged to the include while the parent selected every column. Rather
than open 26 files, the scanner was rewritten to strip include spans by bracket matching, which
returned three candidates:</p>
<table class="t">
  <tr><th>Candidate</th><th>Verdict</th></tr>
  <tr><td>the sponsor query</td><td class="bad">the live defect, fixed</td></tr>
  <tr><td><code>contentEligibility.ts</code></td>
      <td class="ok">documents the same shape deliberately and has no subquery to trigger it</td></tr>
  <tr><td>the comms-hub hit</td><td class="ok">two separate queries inside one Promise.all, not
      one query with both</td></tr>
</table>
<p>So the blast radius was one query, and the discipline of re-measuring rather than trusting the
first scan is what kept this from becoming a 26-file change nobody could review.</p>

<h2 class="sec">4. Verification</h2>
<ul class="tight">
  <li>12 tests on the suite, 3 of them new. They assert the <b>rule</b>, that every ordered column
  appears in <code>attributes</code>, rather than the specific string, so a future query that
  orders by something else is covered too.</li>
  <li>A control test asserts <code>limit</code> and <code>include</code> are both still present,
  because removing either would make the rule vacuous while the test still passed.</li>
  <li>4 mutations, 4 caught. Two survived at first and both were my error rather than a test gap:
  one ordered by a column that <b>is</b> selected, and one landed on the cohort query instead of
  the sponsor query. Re-anchored on the line carrying <code>limit</code>, both were caught.</li>
  <li><b>Production:</b> zero <code>Sponsor.created_at does not exist</code> errors in the twelve
  minutes after the deploy.</li>
</ul>

<h2 class="sec">5. What this does not establish</h2>
<ul class="tight">
  <li><b>Nobody has watched the panel load.</b> Twelve minutes of clean logs is the absence of an
  error, not evidence the businesses block was rendered. The defect class is gone from the query;
  whether the block now shows what it should needs a human to open it.</li>
  <li><b>The guard that swallowed the error is still there.</b> It now has nothing to swallow, but
  a future query in the same function could fail the same silent way.</li>
  <li><b>No lint rule.</b> The pattern is caught by a test on one service, not by anything that
  would stop it being written somewhere new.</li>
</ul>

<p class="small">PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4870
&middot; Session log: <code>docs/sessions/${SESSION}.md</code></p>
`,
});

/* ================================================================= RND-28 */

const r28Visual = htmlDoc({
  title: 'RND-28 visual: the retry was a re-roll, not a correction',
  css: baseCss() + extraCss,
  body: `
<h1>RND-28 &middot; asking the same question louder</h1>
<p class="sub">When a generated card failed its completeness gate, the retry sent a byte-identical
prompt with double the token budget. The logs say tokens were never the problem. Now the retry
carries the model's own output back with a note naming what it left out.</p>

<div class="decide">
<b>It is working in production right now.</b> In the first twelve minutes after the deploy the
live container logged <b>16 card generations and 6 corrected retries</b>. That is the new path
running on real traffic, not a test.
</div>

<h2 class="sec">What 48 hours of production logs actually said</h2>
<table class="t">
  <tr><th>Observation</th><th>Count</th><th>What it rules out</th></tr>
  <tr><td>Structure retries</td><td>7</td><td></td></tr>
  <tr><td>Hard failures after the retry</td><td>6</td><td></td></tr>
  <tr><td>Of those, <code>stop_reason: "stop"</code></td><td class="bad">every single one</td>
      <td class="bad">truncation. The model finished its sentence and still omitted a field</td></tr>
  <tr><td>Of those, <code>missing_marker:confidence</code></td><td class="bad">every single one</td>
      <td class="bad">a vague failure. It was the same field, every time</td></tr>
</table>
<p class="small">A doubled token budget is the remedy for being cut off. Not one of these was cut
off, so the retry was spending twice the tokens to ask an identical question and hope for a
different answer.</p>

<h2 class="sec">The two failure classes, and the right remedy for each</h2>
<table class="t">
  <tr><th>Class</th><th>Signal</th><th>Remedy</th></tr>
  <tr><td>Truncation</td><td>the output stops mid-tag or mid-quote</td>
      <td class="ok">more tokens, and no correction note, because there is nothing to correct</td></tr>
  <tr><td>Structure</td><td>the output is complete and a required field is absent</td>
      <td class="ok">hand the model its own output back and name what is missing</td></tr>
</table>
<p class="small">The retry keeps the doubled budget in both cases, deliberately: headroom is not why
a structure failure happened, but a corrected card is strictly longer than the one that was
rejected, so handing it the original ceiling would invite a truncation on the way to fixing a
structure failure.</p>

<h2 class="sec">One thing stated plainly rather than papered over</h2>
<div class="note">
The module carries a set of truncation codes it will not write notes for. A mutation disabling that
set changed nothing, because none of those codes has an instruction to suppress today. So it is
<b>belt-and-braces, not load-bearing</b>, and the code says so, with three tests pinning the
condition under which it is redundant. A guard that enforces nothing is worth labelling, because
the next person will otherwise trust it.
</div>

${ladder([
  { label: 'Built and tested', state: 'yes', how: '18 tests on the new module, 9 more on the caller' },
  { label: 'Mutation tested', state: 'yes', how: '5 of 6 caught; the survivor is documented above' },
  { label: 'Merged', state: 'yes', how: `${PR}, merged 11 Dec 6:38 PM Central` },
  { label: 'Deployed', state: 'yes', how: 'cardCorrectionNotes.js present in the live image' },
  { label: 'Production verified', state: 'yes', how: '6 retry_corrected events on live traffic in 12 minutes' },
])}

<p class="small">Session ${SESSION}.</p>
`,
});

const r28Record = htmlDoc({
  title: 'RND-28 completion record: an informed retry',
  css: baseCss() + extraCss,
  body: `
<h1>RND-28 completion record</h1>
<p class="sub">Make the intel card retry a revision instead of a re-roll. Closed 11 December 2026,
session ${SESSION}.</p>

<h2 class="sec">1. The defect</h2>
<p>When a generated timeline card failed its completeness gate, the code retried with the same
messages and twice the token budget. Nothing told the model what had been wrong, so the second
attempt was a fresh sample from the same distribution. The only variable changed was the one the
logs show was never binding.</p>

<h2 class="sec">2. What the logs established before any code changed</h2>
<table class="t">
  <tr><th>Window</th><th>Finding</th></tr>
  <tr><td>48 hours of production</td><td>7 structure retries and 6 hard failures</td></tr>
  <tr><td>Every one of them</td><td><code>stop_reason: "stop"</code>, so the model finished and
      still omitted a field. Not truncation.</td></tr>
  <tr><td>Every one of them</td><td><code>missing_marker:confidence</code>. The same field, every
      time, which is a correctable instruction rather than a sampling accident.</td></tr>
</table>
<p>That is the whole case for the change. Without it, "add a correction note" would have been a
plausible idea rather than a measured one.</p>

<h2 class="sec">3. What shipped</h2>
<ul class="tight">
  <li><code>cardCorrectionNotes.ts</code>, which turns a gate failure code into an instruction in
  plain language. It imports the required-marker table from the gate itself rather than restating
  the labels, so a new marker cannot exist without an instruction.</li>
  <li>The caller now sends the model's prior output as an assistant turn plus the correction as a
  user turn, so the second request is a revision of a specific document rather than a repeat of a
  question.</li>
  <li><code>retry_corrected</code> in the structured log, so the next person can tell an informed
  retry from a blind one without reading the code.</li>
  <li>On the final attempt no note is built, because there is no third attempt to inform.</li>
</ul>

<h2 class="sec">4. The guard that enforces nothing, and why it stays</h2>
<p>A set of truncation codes is excluded from note-building, on the principle that telling a model
"you were cut off" is not a correction. A mutation disabling that set changed no test outcome,
because none of the truncation codes currently has an instruction to suppress. Rather than delete
it or pretend it was load-bearing, it is exported, labelled belt-and-braces in the file header, and
pinned by three tests that state the condition under which it is redundant. If someone later adds
an instruction for a truncation code, those tests fail and the guard becomes real.</p>

<h2 class="sec">5. Verification</h2>
<ul class="tight">
  <li>18 tests on the new module, including a control asserting that every marker code the gate can
  emit has an instruction, so the two cannot drift.</li>
  <li>9 new tests on the caller, asserting that the second request <b>differs</b> from the first on
  a structure failure, that it does <b>not</b> differ on a truncation, and that
  <code>retry_corrected</code> appears in the log.</li>
  <li>6 mutations, 5 caught, 1 documented survivor.</li>
  <li><b>Production:</b> 16 card generations and 6 <code>retry_corrected</code> events in the
  twelve minutes after the deploy. The new path is exercised on real traffic.</li>
</ul>

<h2 class="sec">6. What this does not establish</h2>
<ul class="tight">
  <li><b>No success-rate comparison yet.</b> Six corrected retries were observed; whether a
  corrected retry succeeds more often than a blind one needs a longer window and a before-and-after
  measurement. The change is justified by the failure classes, not yet by an outcome.</li>
  <li><b>The missing field is still missing on the first attempt.</b> Fixing the generation prompt
  so <code>confidence</code> is emitted first time is a separate change; this one makes the second
  attempt informed.</li>
  <li><b>Two attempts remains the ceiling.</b> If a corrected retry also fails, the card is
  dropped as before.</li>
</ul>

<p class="small">PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4870
&middot; Session log: <code>docs/sessions/${SESSION}.md</code></p>
`,
});

/* ================================================================= RND-34 */

const r34Visual = htmlDoc({
  title: 'RND-34 visual: the publish path never asked',
  css: baseCss() + extraCss,
  body: `
<h1>RND-34 &middot; two settings nothing ever read</h1>
<p class="sub">The flags existed, the resolvers existed, every writer that consumes them existed,
and a governance test pinned the gap. The publish path simply never asked the question, so setting
either flag changed nothing for a new build.</p>

<div class="decide">
<b>Nothing is waiting on you, and nothing changes yet.</b> The publish path now asks, and both
flags still default off, verified unset in the running container. Turning
<code>SBP_THREE_SURFACES</code> on for one enrollment is now a real test rather than a no-op,
whenever you want it.
</div>

<div class="kpis">
  <div class="kpi"><div class="n">2</div><div class="l">settings nothing read</div></div>
  <div class="kpi"><div class="n">1</div><div class="l">place the answer is resolved</div></div>
  <div class="kpi"><div class="n">29</div><div class="l">tests across the two suites</div></div>
  <div class="kpi"><div class="n">5 / 5</div><div class="l">mutations caught</div></div>
</div>

<h2 class="sec">Everything was in place except the question</h2>
<table class="t">
  <tr><th>Piece</th><th>Before</th></tr>
  <tr><td>The flags and their vocabulary</td><td class="ok">built, with off / all / a list of enrollments</td></tr>
  <tr><td>The resolvers that read them</td><td class="ok">built and tested</td></tr>
  <tr><td>Every writer that consumes the answer</td><td class="ok">built: rows, seeds, documents, pricing</td></tr>
  <tr><td>The publish path asking for it</td><td class="bad">absent, so the answer was never obtained</td></tr>
  <tr><td>Anything reading the flag at all</td><td class="bad">one backfill script, and nothing else</td></tr>
</table>

<h2 class="sec">Resolved once, above both exits</h2>
<p class="small"><code>publishBuild</code> has two return paths: one when the student has no repo
yet and one when they do. A question asked twice can answer differently between rendering a
document and materializing a task, which produces a document with no task or a task with no
document. So the three surface answers are resolved once, above both paths, and handed down.</p>
${stackBar({
  parts: [
    { label: 'resolve once, here', value: 1, color: SEV.ok },
    { label: 'no-repo exit', value: 1, color: MUTED },
    { label: 'with-repo exit', value: 1, color: MUTED },
    { label: 'document render', value: 1, color: MUTED },
  ],
  width: 660,
  height: 24,
})}

<h2 class="sec">The test that pinned the defect on purpose</h2>
<div class="note">
A governance test asserts which modules may read the three-surface flag, and it listed only the
backfill script. The fix therefore had to come through that list, and the list now carries the
orchestrator with the reason written beside it. The same test refuses a module that merely defines
the setting without using it, which is why the config file is deliberately absent from the list.
<b>A gate that has to be edited to let a fix through is a gate doing its job.</b>
</div>

${ladder([
  { label: 'Built and tested', state: 'yes', how: '29 tests across the orchestrator and setup suites' },
  { label: 'Mutation tested', state: 'yes', how: '5 of 5 caught' },
  { label: 'Merged', state: 'yes', how: `${PR}, merged 11 Dec 6:38 PM Central` },
  { label: 'Deployed', state: 'yes', how: 'the live orchestrator and setup module both carry it' },
  { label: 'Production verified', state: 'yes', how: 'present in the live build, both flags unset so the shape stays off' },
])}

<p class="small">Session ${SESSION}.</p>
`,
});

const r34Record = htmlDoc({
  title: 'RND-34 completion record: the publish path asks',
  css: baseCss() + extraCss,
  body: `
<h1>RND-34 completion record</h1>
<p class="sub">A publish never wrote the three-surface shape. Closed 11 December 2026, session
${SESSION}.</p>

<h2 class="sec">1. The defect</h2>
<p>Two settings, <code>SBP_PRODUCT_DEMO</code> and <code>SBP_THREE_SURFACES</code>, had everything
a feature flag needs: a parsed vocabulary of off, all, or a list of enrollment ids; resolver
functions; and consumers in every module that writes a board row, a progress seed, a repo document
or a price. What they did not have was a caller. <code>publishBuild</code> never asked for either
answer, so a publish always wrote the old shape and setting the flag on the production host changed
nothing for a new build.</p>
<p>This was discovered while confirming the opposite: that folding three surfaces into one story
lost nothing. The design was sound and unreachable, which is a harder thing to notice than a design
that is wrong.</p>

<h2 class="sec">2. What shipped</h2>
<ul class="tight">
  <li><code>setupForPublish</code> extended to resolve all three surface questions and return them
  together, so one call answers the whole shape.</li>
  <li>The orchestrator passes the real settings rather than placeholders, and hands the resolved
  answers to all three writers: the no-repo materialize, the document render, and the with-repo
  materialize.</li>
  <li>Comments recording why the product demo gets no retired-setup branch, because STORY-950 is
  not a setup story, and why the three-surface answer needs no row lookup.</li>
</ul>

<h2 class="sec">3. Resolved once, deliberately</h2>
<p><code>publishBuild</code> returns from two places: one when the student has no repository bound
yet, and one when they do. Asking the shape question separately in each writer would allow two
answers inside a single publish, which produces a document describing one story and a board row
describing another. That is the defect class that produced RND-37 one layer up. So the answer is
obtained once, above both exits, and passed down.</p>

<h2 class="sec">4. The governance test that had to be edited</h2>
<p>A test asserts which modules may dereference the three-surface flag, and it listed only the
backfill script, deliberately pinning the fact that nothing in the live path read it. The fix could
only land by adding the orchestrator to that list with a stated reason, which is the correct way
through a gate rather than around it.</p>
<p>The same test refuses a module that defines the setting without using it, so the config file is
intentionally not on the list. An attempt to add it failed the test's own vacuity check, which is
the test proving it can fail.</p>

<h2 class="sec">5. Verification</h2>
<ul class="tight">
  <li>29 tests across two suites: 8 new on the orchestrator and 21 on the setup module, 7 of those
  new.</li>
  <li>5 mutations, 5 caught. One survived the first attempt: passing null for both flags left every
  test green, because the resolver is mocked. That was a real gap, closed by an eighth test that
  compares the settings handed down against the environment values themselves rather than merely
  checking a key is present.</li>
  <li>Two further mutations missed their anchor twice before landing, which is worth recording
  because an anchor miss reports as a pass and is indistinguishable from a caught mutation if
  nobody reads the output.</li>
  <li><b>Production:</b> the live orchestrator and setup module both carry the resolution, read from
  the running container after the deploy. Both flags are unset in the container environment, so the
  new shape stays off.</li>
</ul>

<h2 class="sec">6. What this does not establish</h2>
<ul class="tight">
  <li><b>No build has used the new shape.</b> The flags are off, so every publish still writes the
  old shape. What changed is that turning one on is now a real test instead of a no-op.</li>
  <li><b>Accuracy of the shape itself is untested in the field.</b> The composed story, its 19
  criteria and its document are exercised only by tests.</li>
  <li><b>Ten existing STORY-900 rows were deliberately left alone</b>, four of them already
  completed by students. Grandfathering them was the explicit choice over migrating them.</li>
</ul>

<p class="small">PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4870
&middot; Session log: <code>docs/sessions/${SESSION}.md</code></p>
`,
});

/* ================================================================= render */

const JOBS = [
  { html: r26Visual, out: 'RND26-1-VISUAL-orphaned-job-blocks-its-zip.pdf', maxPages: 1 },
  { html: r26Record, out: 'RND26-2-COMPLETION-RECORD.pdf' },
  { html: r27Visual, out: 'RND27-1-VISUAL-order-only-what-you-select.pdf', maxPages: 1 },
  { html: r27Record, out: 'RND27-2-COMPLETION-RECORD.pdf' },
  { html: r28Visual, out: 'RND28-1-VISUAL-retry-as-revision.pdf', maxPages: 1 },
  { html: r28Record, out: 'RND28-2-COMPLETION-RECORD.pdf' },
  { html: r34Visual, out: 'RND34-1-VISUAL-the-publish-path-asks.pdf', maxPages: 1 },
  { html: r34Record, out: 'RND34-2-COMPLETION-RECORD.pdf' },
];

(async () => {
  const seen = new Map();
  for (const j of JOBS) {
    const r = await renderPdf({
      html: j.html,
      outPath: path.join(OUT, j.out),
      maxPages: j.maxPages || 0,
    });
    // The close gate identifies "the same PDF" as "<lowercased filename>:<filesize>", so two
    // artifacts colliding on both would read as one recycled file and refuse the close.
    const id = `${j.out.toLowerCase()}:${r.bytes}`;
    if (seen.has(id)) throw new Error(`identity collision: ${j.out} matches ${seen.get(id)}`);
    seen.set(id, j.out);
    console.log(`${j.out}  ${r.pages} page(s)  ${r.bytes} bytes`);
  }
  console.log(`\n${JOBS.length} artifacts, ${seen.size} distinct identities, in ${OUT}`);
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
