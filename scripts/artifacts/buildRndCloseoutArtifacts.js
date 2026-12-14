/**
 * Closeout artifacts for RND-30, RND-36 and RND-37.
 *
 * Six PDFs: for each ticket a ONE-PAGE visual that leads with the decision the reader
 * has to make, then the completion record. The page limit is enforced by the renderer
 * rather than by me promising it fits.
 *
 * Every number here was measured on 11 December 2026, either from `origin/main` or by
 * reading the running production container, never from a ticket body alone. Where a
 * ticket's own evidence has since gone stale, the artifact says so instead of repeating it.
 *
 * Run:  node scripts/artifacts/buildRndCloseoutArtifacts.js
 * (set ARTIFACT_CHROMIUM when Playwright has no browser of its own on this machine)
 */
const path = require('path');

const R = path.join(__dirname);
const { renderPdf, htmlDoc } = require(path.join(R, 'renderArtifactPdf.js'));
const { TOKENS, esc, baseCss, barChart, stackBar } = require(path.join(R, 'artifactTheme.js'));

const OUT = path.join(__dirname, '..', '..', 'docs', 'artifacts', 'RND-CLOSEOUT-2026-12-11');
const { INK, MUTED, BORDER, BG_ALT, CHERRY, CHERRY_DEEP, SEV } = TOKENS;

const SESSION = 'CC-20261204-d3m1';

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
.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}
`;

/** The shipping ladder, drawn so nobody can read "merged" as "live". */
function ladder(rungs) {
  const row = (r) => {
    const cls = r.state === 'yes' ? 'ok' : r.state === 'no' ? 'bad' : 'watch';
    const mark = r.state === 'yes' ? 'YES' : r.state === 'no' ? 'NO' : 'N/A';
    return `<tr><td>${esc(r.label)}</td><td class="${cls}">${mark}</td><td>${r.how}</td></tr>`;
  };
  return `<table class="t"><tr><th>Rung</th><th>Reached</th><th>Evidence</th></tr>
${rungs.map(row).join('\n')}</table>`;
}

/* ================================================================= RND-30 */

const rnd30Visual = htmlDoc({
  title: 'RND-30 visual: the build plan can say what it is building',
  css: baseCss() + extraCss,
  body: `
<h1>RND-30 &middot; form_factor is live, and already too narrow</h1>
<p class="sub">A build plan described the work in full and said nothing about what the thing
being built actually is. One field fixed that. PR #4830, merged and running in production.</p>

<div class="decide">
<b>The decision in front of you:</b> the field holds <b>one value per plan</b>, and the first
real engagement needs <b>three</b> at once. A staff web app, a customer portal, and two pieces
with no screen at all. Keep one headline value per plan, or derive a form factor per surface?
<b>Recommendation: leave the plan-level field as the headline and derive per surface</b>, because
that needs no contract change and nothing reads the field yet.
</div>

<div class="kpis">
  <div class="kpi"><div class="n">8</div><div class="l">values in the closed vocabulary</div></div>
  <div class="kpi"><div class="n">1</div><div class="l">value a plan can carry</div></div>
  <div class="kpi"><div class="n">3</div><div class="l">surfaces Great Outdoors needs</div></div>
  <div class="kpi"><div class="n">0</div><div class="l">plans carrying one yet</div></div>
</div>

<h2 class="sec">The product vocabulary before this field existed</h2>
${stackBar({
  parts: [
    { label: '1,313 published stories say nothing', value: 1313, color: SEV.bad },
    { label: '562 carry a page name and a verb', value: 562, color: SEV.watch },
  ],
  width: 660,
  height: 26,
})}
<p class="small">The whole vocabulary was <code>StoryWorkspace</code>, a free-text page name and
a verb, empty on 1,313 of 1,875 published stories. A repo-wide search for form_factor,
formFactor, "chrome extension" or deliverable_type returned zero files. None of intake's twenty
understanding dimensions asks what the product is; the file says so itself, that every other
dimension describes the shape of a problem.</p>

<h2 class="sec">What the eight values are, and why the list is closed</h2>
<table class="t">
  <tr><th>Has a screen</th><th>Has no screen</th><th>Says so honestly</th></tr>
  <tr>
    <td><code>web_app</code>, <code>portal</code>, <code>mobile_app</code>,
        <code>browser_extension</code>, <code>chat_bot</code>, <code>embedded_widget</code></td>
    <td><code>headless_service</code></td>
    <td><code>undecided</code></td>
  </tr>
</table>
<p class="small">Three states stay distinct: absent, undecided, decided. A malformed value parses
to null rather than defaulting, because a default mints a product decision nobody made. That is
the same defect class as the autonomy metrics in RND-23, where a null became a confident zero.</p>

<h2 class="sec">Where this actually is on the ladder</h2>
${ladder([
  { label: 'Built and tested', state: 'yes', how: '79 tests on the two contract suites; 203 suites / 3,544 tests green' },
  { label: 'Mutation tested', state: 'yes', how: '4 of 4 mutations caught (3, 2, 2 and 2 failures)' },
  { label: 'Merged', state: 'yes', how: 'PR #4830' },
  { label: 'Deployed', state: 'yes', how: 'image accelerator-backend:main, zero restarts' },
  { label: 'Production verified', state: 'yes', how: 'all eight values read out of the live planFormFactor.js on 11 Dec' },
])}

<h2 class="sec">What this does not establish</h2>
<ul class="tight">
  <li>Nothing reads the field yet. No Command Center tab renders it and no intake question asks
  for it, both deliberately left to a later phase.</li>
  <li>No existing plan carries one, and no backfill was attempted, because inferring a form
  factor from an old brief is exactly the guess this field exists to prevent.</li>
  <li>The model's accuracy at classifying its own plan is unmeasured until real plans are
  generated with the field in place.</li>
</ul>

<p class="small">Session ${SESSION}. Measured 11 December 2026 against origin/main and the
running production container.</p>
`,
});

const rnd30Record = htmlDoc({
  title: 'RND-30 completion record: form_factor on the build plan',
  css: baseCss() + extraCss,
  body: `
<h1>RND-30 completion record</h1>
<p class="sub">Build plan can finally say what it is building (form_factor). Closed 11 December
2026, session ${SESSION}.</p>

<h2 class="sec">1. What the ticket asked</h2>
<p>A build plan carried requirements, stories, agents, releases and guardrails, and said nothing
about what kind of artifact was being built. The Command Center explains how we build it and the
connected demo explains how it runs afterwards, so the missing middle layer was the thing itself:
an app, a website, a browser extension, a service with no screen. Intake never asked and the
plan could not say.</p>

<h2 class="sec">2. What shipped</h2>
<ul class="tight">
  <li><code>planFormFactor.ts</code>, a new module holding the closed vocabulary rather than
  pushing <code>planContract.ts</code> past its 500-line ceiling.</li>
  <li>The field and its schema entry on the build plan, so structured output forces the model to
  emit the key on every plan.</li>
  <li>Prompt guidance telling the model to classify the plan's own content, so answering the
  question fabricates nothing.</li>
  <li>The module written into the <code>build-student-project</code> runbook, because a
  governance gate fails any new SBP module that is not documented.</li>
</ul>

<h2 class="sec">3. Three decisions worth knowing</h2>
<table class="t">
  <tr><th>Decision</th><th>Why</th></tr>
  <tr><td>The model emits it</td>
      <td>It classifies the plan's own content, so there is nothing to invent. Asking a human
      would have added an intake question for a value already implied by the brief.</td></tr>
  <tr><td><code>undecided</code> is a first-class answer</td>
      <td>Strict structured output forces the key on every plan. Without an honest "the brief
      does not say", that guarantees a guess on every vague brief.</td></tr>
  <tr><td>Absent, undecided and decided stay distinct</td>
      <td>A malformed value parses to null rather than defaulting. A default is a product
      decision nobody made, which is the RND-23 failure one layer down.</td></tr>
</table>

<h2 class="sec">4. Verification</h2>
<ul class="tight">
  <li>79 tests across the two contract suites.</li>
  <li>Full SBP and factory-contract run green at 203 suites / 3,544 tests.</li>
  <li>Zero typecheck errors in all three touched files.</li>
  <li>Four mutation checks, all four caught, at 3, 2, 2 and 2 failures. A check that cannot fail
  is decoration, so each one was broken on purpose and confirmed to break the suite.</li>
  <li>Production, read on 11 December 2026 from the running container rather than inferred from
  the merge: <code>planFormFactor.js</code> is present in the live build and carries all eight
  values. Image <code>ghcr.io/colaberryintern/accelerator-backend:main</code>.</li>
</ul>

<h2 class="sec">5. The open decision this leaves</h2>
<p>The field holds one value per plan. The first engagement to need it, the Great Outdoors
catering build, needs three at once: a staff web app across four workspaces, a customer portal
across two, and two headless pieces that have no screen and are how its answered-call target is
actually met.</p>
<div class="decide">
<b>Recommendation.</b> Leave the plan-level field as a headline and derive a form factor per
surface. It needs no contract change, keeps the field honest for plans that really do build one
thing, and is reversible. Widening the field to a list is the change that cannot be undone
quietly, because every consumer then has to handle both shapes.
</div>

<h2 class="sec">6. What this does not establish</h2>
<ul class="tight">
  <li>Nothing reads the field. The Command Center has no tab for it and intake has no question
  for it, so a plan can carry a form factor that no human ever sees.</li>
  <li>No backfill. Inferring a form factor from an old brief is the guess the field exists to
  prevent, so old plans stay absent rather than being filled in with a plausible value.</li>
  <li>Accuracy is unmeasured. The model has not yet classified a real plan with this field in
  place, so nobody knows how often it picks the right value or reaches for
  <code>undecided</code>.</li>
</ul>

<h2 class="sec">7. Evidence trail</h2>
<ul class="tight">
  <li>PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4830</li>
  <li>Modules on origin/main: <code>backend/src/services/sbp/planFormFactor.ts</code>, with the
  field and schema entry in <code>planContract.ts</code>.</li>
  <li>Runbook: the <code>build-student-project</code> skill, module inventory section.</li>
  <li>Session log: <code>docs/sessions/${SESSION}.md</code>.</li>
</ul>

<p class="small">Closed because the work is shipped and verified in production. The open decision
above is a product call, not unfinished work, and does not keep this ticket open.</p>
`,
});

/* ================================================================= RND-36 */

const rnd36Visual = htmlDoc({
  title: 'RND-36 visual: three-surface build order',
  css: baseCss() + extraCss,
  body: `
<h1>RND-36 &middot; the build order is stated three times, gated nowhere</h1>
<p class="sub">Folding three board rows into one story removed the only mechanism that enforced
their order. Closing this ticket with a finding, because the fix it asked for is already in the
code and the fix it did not ask for has no mechanism.</p>

<div class="decide">
<b>The decision in front of you:</b> the ticket offered two ways out. Option (b), ordering the
composed criteria so the checklist reads as a sequence, <b>is already in the code and was already
there when the ticket was filed</b>. So the real question is narrower: accept that a stated order
plus an ordered checklist is enough, or build a hard gate inside one story, which has no
mechanism today. <b>Recommendation: accept it.</b>
</div>

<h2 class="sec">The order, and why it is a dependency rather than a preference</h2>
<table class="t">
  <tr><th>#</th><th>Surface</th><th>Built for</th><th>Why it sits here</th></tr>
  <tr><td>1</td><td>Command Center</td><td>you, the builder</td>
      <td>authors the data model the operating demo is shaped from</td></tr>
  <tr><td>2</td><td>operating demo</td><td>whoever runs the system after it ships</td>
      <td>needs the Command Center's data model to fill its screens</td></tr>
  <tr><td>3</td><td>product demo</td><td>the client</td>
      <td>links out to the other two, so they must exist first</td></tr>
</table>
<p class="small">Quoted from <code>SURFACE_BUILD_ORDER</code> in
<code>threeSurfaceStory.ts</code>. A student who starts with the product demo builds links to
nothing, which is the concrete failure the old gate prevented.</p>

<h2 class="sec">What enforces it now, and what does not</h2>
<table class="t">
  <tr><th>Mechanism</th><th>Then (three rows)</th><th>Now (one row)</th></tr>
  <tr><td>A board gate between rows</td>
      <td class="ok">blocked_by set on STORY-900 and STORY-950</td>
      <td class="bad">gone, and there is only one row to gate</td></tr>
  <tr><td>The prompt states the order</td>
      <td class="watch">three unrelated prompts, no shared order</td>
      <td class="ok">one prompt, order stated as a dependency</td></tr>
  <tr><td>The checklist reads as a sequence</td>
      <td class="bad">three separate acceptance lists</td>
      <td class="ok">19 criteria, each tagged by surface, in build order</td></tr>
  <tr><td>A hard gate inside one story</td>
      <td class="bad">never existed</td>
      <td class="bad">no mechanism exists to build one</td></tr>
</table>

<h2 class="sec">A correction to this ticket's own evidence</h2>
<div class="note">
The ticket said <code>SURFACE_BUILD_ORDER</code> is referenced at two lines and that both assemble
prompt text. That was true when it was filed and is no longer. It now reaches four modules: the
prompt, the repo document, the composed criteria, and the pricing, where
<code>THREE_SURFACE_UNITS</code> is its length so that adding a fourth surface re-prices the story
automatically. <b>None of the four is an order gate</b>, so the finding stands while its supporting
sentence does not.
</div>

<h2 class="sec">What a real gate would cost</h2>
<ul class="tight">
  <li>Partial completion per surface does not exist. A board row is done or not done, so there is
  nothing to hold the second surface against.</li>
  <li>That is RND-35, and it needs a product decision before any code: whether a student can bank
  one surface at a time. "Accept it" is a legitimate answer that closes RND-35 with no code.</li>
  <li>Until then a gate would have to invent its own notion of surface progress, which is a new
  contract rather than a port of the old one.</li>
</ul>

<p class="small">Found by PR #4863. Verified against origin/main on 11 December 2026.
Session ${SESSION}.</p>
`,
});

const rnd36Record = htmlDoc({
  title: 'RND-36 completion record: build order is stated, not gated',
  css: baseCss() + extraCss,
  body: `
<h1>RND-36 completion record</h1>
<p class="sub">Three-surface build order is prompt prose, not an enforced gate. Closed with a
finding on 11 December 2026, session ${SESSION}.</p>

<h2 class="sec">1. What the ticket asked</h2>
<p>The three surfaces have a real dependency order. While they were three board rows,
<code>legacySurfaceRows.ts</code> enforced it with <code>blocked_by</code>: STORY-900 was blocked
by the Command Center, and STORY-950 by a resolved list of both. Folding them into one STORY-000
row removed that gate, leaving the order stated in a sentence inside the prompt. The ticket asked
whether to accept that, or to order the composed criteria so the checklist itself reads as a
sequence.</p>

<h2 class="sec">2. The finding</h2>
<p><b>Option (b) is already implemented, and already was when the ticket was written.</b>
<code>threeSurfaceAcceptance()</code> composes the 19 criteria by concatenating the three
acceptance lists in build order, and prefixes every criterion with a tag naming its surface. A
student reading the checklist reads Command Center criteria, then operating demo, then product
demo, in that order, with each line saying which surface it belongs to.</p>
<p>So the choice the ticket framed has collapsed to one option: accept that a stated dependency
plus an ordered, surface-tagged checklist is the enforcement, or build something that does not
exist yet.</p>

<h2 class="sec">3. What is enforced, measured against origin/main</h2>
<table class="t">
  <tr><th>Claim</th><th>Where</th><th>Status</th></tr>
  <tr><td>The order is declared in one place</td>
      <td><code>SURFACE_BUILD_ORDER</code>, threeSurfaceStory.ts</td>
      <td class="ok">yes, with a why_here reason per surface</td></tr>
  <tr><td>The prompt states it as a dependency</td>
      <td>the composed STORY-000 prompt</td>
      <td class="ok">yes, in the words "a dependency, not a preference"</td></tr>
  <tr><td>The checklist reads as a sequence</td>
      <td><code>threeSurfaceAcceptance()</code></td>
      <td class="ok">yes, 19 criteria tagged by surface in build order</td></tr>
  <tr><td>A machine refuses out-of-order work</td>
      <td>nowhere</td>
      <td class="bad">no, and no mechanism exists</td></tr>
</table>

<h2 class="sec">4. The correction this closeout makes</h2>
<p>The ticket's evidence line said <code>SURFACE_BUILD_ORDER</code> is referenced at two lines and
that both assemble prompt text. Re-measured on origin/main, it now reaches four modules:</p>
<ul class="tight">
  <li>the prompt composer, which states the order to the student;</li>
  <li><code>story000Document.ts</code>, which renders it into the repo document;</li>
  <li>the composed acceptance criteria, in order;</li>
  <li><code>verification/storyPoints.ts</code>, where <code>THREE_SURFACE_UNITS</code> is its
  length, so adding a fourth surface re-prices the story rather than silently short-changing it.</li>
</ul>
<p>None of the four gates order. The finding is unchanged; the sentence supporting it was stale
and is corrected here rather than carried forward.</p>

<h2 class="sec">5. Why a hard gate is not the next step</h2>
<p>A gate needs something to hold work against, and partial completion per surface does not exist.
A board row is done or not done. Inventing surface-level progress just to gate order would create
a new contract and a new place for the board and the verifier to disagree, which is the exact
defect class that produced RND-37 one layer up. The honest sequence is to settle RND-35, whether a
student banks one surface at a time, and only then ask whether order needs a machine.</p>

<h2 class="sec">6. Recommendation</h2>
<div class="decide">
<b>Accept it.</b> The order is declared once, stated to the student as a dependency, and carried
through a checklist that reads in sequence and names the surface on every line. The remaining risk
is a student who ignores all three, and a board gate never stopped that either: the old
<code>blocked_by</code> stopped a row from being <i>checked</i> early, not from being worked early.
</div>

<h2 class="sec">7. What this does not establish</h2>
<ul class="tight">
  <li>No student has built in the three-surface shape. <code>SBP_THREE_SURFACES</code> is unset in
  production, so the ordered checklist has never been read by anyone outside a test.</li>
  <li>Nothing measures whether students follow the order. There is no telemetry on which surface
  they start with, so "the prompt is enough" is a judgment rather than a finding.</li>
  <li>This closeout changes no code. It records a measurement and a recommendation.</li>
</ul>

<p class="small">Found by PR #4863. Related: RND-35 (partial credit per surface), which is the
input a real gate would need. Session log: <code>docs/sessions/${SESSION}.md</code>.</p>
`,
});

/* ================================================================= RND-37 */

const rnd37Visual = htmlDoc({
  title: 'RND-37 visual: the repo document now describes the story it grades',
  css: baseCss() + extraCss,
  body: `
<h1>RND-37 &middot; fixed, merged, and live in production</h1>
<p class="sub">The board row asked a student to build three surfaces while the document in their
repo briefed only one. PR #4866 made one renderer serve both shapes. Verified by reading the
running container, not the merge status.</p>

<div class="decide">
<b>Nothing is waiting on you.</b> The number that matters is the one that proves nothing broke:
the one-surface document renders <b>byte-identical across all six option branches, 6 identical and
0 changed</b>. The three-surface shape has never run in production, so every document any student
already holds came from that path.
</div>

<div class="kpis">
  <div class="kpi"><div class="n">6 / 6</div><div class="l">branches byte-identical after the split</div></div>
  <div class="kpi"><div class="n">14 / 14</div><div class="l">mutations caught</div></div>
  <div class="kpi"><div class="n">3,901</div><div class="l">tests green, 49 of them new</div></div>
  <div class="kpi"><div class="n">1,024</div><div class="l">lines, down from 1,220</div></div>
</div>

<h2 class="sec">The defect, in one line each</h2>
<table class="t">
  <tr><th></th><th>Before</th><th>After</th></tr>
  <tr><td>Row, prompt, seed</td>
      <td class="ok">19 criteria, 64,466-char prompt naming all three paths, one seed</td>
      <td class="ok">all unchanged</td></tr>
  <tr><td>Repo document</td><td class="bad">50,177 chars, identical in both shapes, silent about two of the three surfaces</td>
      <td class="ok">composed the way the prompt and criteria already were</td></tr>
  <tr><td>STORY-900 / 950 docs</td><td class="bad">written and indexed for rows that were never created</td>
      <td class="ok">suppressed on the composed shape</td></tr>
</table>

<h2 class="sec">Why it was not a one-line fix</h2>
${barChart({
  rows: [
    { label: 'commandCenterStory.ts before', value: 1220, display: '1,220 lines', color: SEV.bad },
    { label: 'the hard ceiling in CLAUDE.md', value: 500, display: '500', color: MUTED },
    { label: 'commandCenterStory.ts after', value: 1024, display: '1,024 lines', color: SEV.watch },
    { label: 'story000Document.ts, extracted', value: 422, display: '422 lines', color: SEV.ok },
    { label: 'surfaceRenderPlan.ts, the new gate', value: 112, display: '112 lines', color: SEV.ok },
  ],
  max: 1250,
  width: 660,
  barH: 16,
  gap: 5,
  labelW: 215,
})}
<p class="small">Past its ceiling and grandfathered only until the next change touched it, so the
renderer was extracted rather than edited in place. One renderer serves both shapes: a second
function beside the first would have reintroduced the same two-sources defect one level up.</p>

<h2 class="sec">Where this is on the ladder</h2>
${ladder([
  { label: 'Built and tested', state: 'yes', how: '222 suites / 3,901 tests, 49 new' },
  { label: 'Mutation tested', state: 'yes', how: '14 of 14 mutations caught' },
  { label: 'Merged', state: 'yes', how: 'PR #4866, merged 11 Dec 19:12 UTC' },
  { label: 'Deployed', state: 'yes', how: 'both new modules present in the live image' },
  { label: 'Production verified', state: 'yes', how: 'live surfaceRenderPlan.js picks threeSurfaceStoryDoc; renderDocs.js consumes the plan' },
])}

<h2 class="sec">What this does not establish</h2>
<ul class="tight">
  <li><code>SBP_THREE_SURFACES</code> is unset in production, so the composed document has never
  been written for a real student. The fix is live and inert.</li>
  <li>The flag should stay unset until RND-34 deploys, because the publish path still does not ask
  for the shape. Verified today: the live orchestrator carries zero references to it.</li>
</ul>

<p class="small">Session ${SESSION}. Verified 11 December 2026 against origin/main and the running
production container.</p>
`,
});

const rnd37Record = htmlDoc({
  title: 'RND-37 completion record: one renderer, both shapes',
  css: baseCss() + extraCss,
  body: `
<h1>RND-37 completion record</h1>
<p class="sub">Three-surface STORY-000.md still briefs only the Command Center. Closed 11 December
2026, session ${SESSION}.</p>

<h2 class="sec">1. What the ticket asked</h2>
<p>Ali asked on 11 December to confirm that nothing is lost by folding the three surfaces into one
story. Measured against the real renderer rather than read off the source, one thing was:
<code>docs/stories/STORY-000.md</code>, the document in the student's own repo, came out
byte-identical in both shapes and said nothing about the operating demo or the product demo. The
board row asked for three surfaces; the document asked for one.</p>

<h2 class="sec">2. Where the depth was already intact</h2>
<table class="t">
  <tr><th>Surface of the story</th><th>Three rows</th><th>One row</th><th>Lost?</th></tr>
  <tr><td>Acceptance criteria</td><td>5 + 6 + 8 = 19</td><td>19, each tagged by surface</td>
      <td class="ok">nothing</td></tr>
  <tr><td>Board row prompt</td><td>45,115 + 13,218 + 4,815 = 63,148 chars</td>
      <td>64,466 chars, 1,318 longer, names all three artifact paths</td>
      <td class="ok">nothing</td></tr>
  <tr><td>Progress seed</td><td>three entries</td><td>one entry, all 19 criteria</td>
      <td class="ok">nothing</td></tr>
  <tr><td>Repo document</td><td>one surface</td><td class="bad">one surface</td>
      <td class="bad">two of three surfaces</td></tr>
</table>

<h2 class="sec">3. The defect, precisely</h2>
<p><code>renderDocs</code> accepted the three-surface flag and passed it to the progress seeds
only. The document itself was built by a renderer with no knowledge of the shape, so the board row
carried the three-surface brief while the repo document carried the one-surface brief, and the two
disagreed about what the story asks for. That is the same class as the earlier two-renderings
defect: one story rendered from two sources, one updated and one not.</p>
<p>A second, related mismatch: documents did not respect the shape while rows and seeds did. With
the composed shape on and either demo flag also on, STORY-900.md and STORY-950.md were still
written and still indexed, briefs for board rows that were deliberately never created.</p>

<h2 class="sec">4. What shipped</h2>
<ul class="tight">
  <li><code>story000Document.ts</code>, 422 lines, extracted from
  <code>commandCenterStory.ts</code>, which went from 1,220 lines to 1,024. The module was past
  the 500-line hard ceiling and grandfathered only until the next change touched it, so the split
  was required before new code could go in.</li>
  <li><b>One renderer serving both shapes</b>, with each shape supplying only its own index,
  criteria and seed block. A second function beside the first would have reintroduced the same
  defect one level up.</li>
  <li><code>surfaceRenderPlan.ts</code>, 112 lines, holding the shape decision that previously
  existed nowhere. It resolves once and tells every writer what to render.</li>
  <li>STORIES.md and the per-surface documents now follow the shape, so a document is written only
  for a row that exists.</li>
</ul>

<h2 class="sec">5. One distinction in the gate that runs both ways</h2>
<p>On the composed shape the STORY-900 and STORY-950 <b>documents</b> must not render, but the
demo <b>engine kit</b> must. Surface 2 is the operating demo, so suppressing the kit along with
the document would brief a student to build a demo and hand them nothing to build it with. The
gate makes that distinction explicitly rather than treating "three surfaces" as a single switch.</p>

<h2 class="sec">6. Verification</h2>
<ul class="tight">
  <li><b>Byte-identity proven, not asserted.</b> All six option branches were rendered before and
  after the extraction and diffed: 6 identical, 0 changed. That is what protects every document a
  student already holds, since the composed shape has never run in production.</li>
  <li>222 suites / 3,901 tests pass, 49 of them new.</li>
  <li>14 mutations run, 14 caught.</li>
  <li>CI green on the pushed head: 12 checks passed, 1 skipped, 0 failures in 720 seconds.</li>
  <li><b>Production, read from the running container on 11 December 2026:</b> both new modules are
  in the live image; <code>surfaceRenderPlan.js</code> carries the shape and selects the
  three-surface renderer; <code>story000Document.js</code> exports both entry points;
  <code>renderDocs.js</code> consumes the plan.</li>
</ul>

<h2 class="sec">7. What this does not establish</h2>
<ul class="tight">
  <li><b>The fix is live and inert.</b> <code>SBP_THREE_SURFACES</code> is unset in production, so
  no real student has received the composed document.</li>
  <li><b>The flag must stay unset.</b> The publish path still never asks for the shape, verified
  today: the live orchestrator carries zero references to it. That is RND-34, built and green on
  PR #4870 but not merged, so turning the flag on today would change nothing for a new build.</li>
  <li>No student board changed. Both flags default off and the ten existing STORY-900 rows were
  deliberately left untouched.</li>
</ul>

<h2 class="sec">8. Evidence trail</h2>
<ul class="tight">
  <li>PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4866</li>
  <li>Modules on origin/main: <code>backend/src/services/sbp/story000Document.ts</code>,
  <code>surfaceRenderPlan.ts</code>.</li>
  <li>Session log: <code>docs/sessions/${SESSION}.md</code>.</li>
</ul>

<p class="small">Closed because the work is merged, deployed and verified in the running build. The
inertness above is by design and is tracked by RND-34, not by this ticket.</p>
`,
});

/* ================================================================= render */

const JOBS = [
  { html: rnd30Visual, out: 'RND30-1-VISUAL-form-factor-live.pdf', maxPages: 1 },
  { html: rnd30Record, out: 'RND30-2-COMPLETION-RECORD.pdf' },
  { html: rnd36Visual, out: 'RND36-1-VISUAL-build-order-finding.pdf', maxPages: 1 },
  { html: rnd36Record, out: 'RND36-2-COMPLETION-RECORD.pdf' },
  { html: rnd37Visual, out: 'RND37-1-VISUAL-document-matches-row.pdf', maxPages: 1 },
  { html: rnd37Record, out: 'RND37-2-COMPLETION-RECORD.pdf' },
];

(async () => {
  const seen = new Map();
  for (const j of JOBS) {
    const r = await renderPdf({
      html: j.html,
      outPath: path.join(OUT, j.out),
      maxPages: j.maxPages || 0,
    });
    // Identity in the close gate is "<lowercased filename>:<filesize>", so two artifacts that
    // collide on both would read as one recycled PDF and refuse the close. Caught here rather
    // than discovered at the gate.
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
