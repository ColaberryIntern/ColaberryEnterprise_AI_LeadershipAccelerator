/**
 * D2's two artifacts: the one-page visual and the verification document.
 *
 * D2 is "the design layer: make the 27 fixed tokens derivable", todo 10577056106 in the
 * demo-design list. The visual has to carry one number above all others: the diagnosis that
 * started this ladder said 28 tokens with one varying per business, and the measurement on the
 * route that actually matters said ZERO. Everything else on the page is downstream of that.
 *
 * Pure string functions, no network, as `artifactTheme.js` explains. Every number on these pages
 * came out of a test run recorded in `docs/sessions/CC-20261204-d3m1.md`, not out of an estimate.
 */
const { TOKENS, SEV, esc, baseCss, barChart } = require('../artifactTheme');

const GROUPS = [
  ['Type', '2', 'display, body', 'Both typefaces were written into the stylesheet'],
  ['Brand', '3', 'accent, accent-ink, rail', 'The one a business actually states'],
  ['Surface', '5', 'ground, surface, line, wash, demo', 'The room the content sits in'],
  ['Text', '2', 'ink, muted', 'Legibility lives here'],
  ['Status', '10', 'ok, att, bad, live families', 'Tone, not decoration'],
  ['Chart', '6', 'series, grid, now, chart-ink', 'The part read at a glance'],
];

const MUTATIONS = [
  'Lets any colour string through instead of a hex literal',
  'Widens the colour grammar so a function slips in',
  'Takes a typeface stack from the spec instead of looking the name up',
  'Stops checking that a token name is one the engine defines',
  'Writes the raw value for a typeface rather than the resolved stack',
  'Emits a token whose value it just judged unsafe',
  'Loses the token order, so the same design is not the same bytes',
  'Treats a non-object design as acceptable',
  'Leaves an empty :root behind when there is no design',
  'Ignores app.accent, re-creating the defect this ticket closes',
  'Writes the spec instead of refusing an unsafe design',
];

const PR = 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4715';

function shell(title, body, landscape) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title><style>${baseCss()}
  .pg { padding: 0; }
  h1 { font-size: ${landscape ? '20px' : '22px'}; margin: 0 0 2px; letter-spacing: -.02em; }
  .sub { color: ${TOKENS.MUTED}; font-size: ${landscape ? '10.5px' : '12px'}; margin: 0 0 ${landscape ? '10px' : '16px'}; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .box { border: 1px solid ${TOKENS.BORDER}; border-radius: 5px; padding: 7px 9px; background: #fff; }
  .box h3 { margin: 0 0 2px; font-size: 11px; letter-spacing: -.01em; }
  .box .n { float: right; font-size: 15px; font-weight: 700; color: ${TOKENS.CHERRY_DEEP}; line-height: 1; }
  .ev { color: ${TOKENS.MUTED}; font-size: 8.4px; font-family: Consolas, monospace; margin: 0 0 2px; }
  .box p.w { font-size: 8.8px; color: ${TOKENS.INK}; margin: 0; }
  .flow { display: flex; align-items: stretch; gap: 0; margin: 9px 0 10px; }
  .step { flex: 1; border: 1px solid ${TOKENS.BORDER}; border-left: 3px solid ${TOKENS.CHERRY}; border-radius: 4px;
          padding: 6px 8px; background: ${TOKENS.BG_ALT}; }
  .step b { display: block; font-size: 10px; }
  .step span { font-size: 8.6px; color: ${TOKENS.MUTED}; }
  .arrow { align-self: center; padding: 0 5px; color: ${TOKENS.MUTED}; font-size: 13px; }
  .hdr { background: ${TOKENS.CHERRY_BG}; border-left: 3px solid ${TOKENS.CHERRY_DEEP}; padding: 7px 10px;
         border-radius: 4px; margin: 0 0 9px; font-size: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 9.6px; }
  th { text-align: left; border-bottom: 1.5px solid ${TOKENS.BORDER}; padding: 3px 5px; font-size: 8.8px;
       text-transform: uppercase; letter-spacing: .04em; color: ${TOKENS.MUTED}; }
  td { border-bottom: 1px solid ${TOKENS.BORDER}; padding: 3px 5px; vertical-align: top; }
  .ok { color: ${SEV.ok}; font-weight: 700; }
  .bad { color: ${SEV.bad}; font-weight: 700; }
  code { font-family: Consolas, monospace; font-size: .92em; }
  .foot { margin-top: 10px; color: ${TOKENS.MUTED}; font-size: 8.4px; border-top: 1px solid ${TOKENS.BORDER}; padding-top: 5px; }
  h2 { font-size: 13px; margin: 15px 0 5px; letter-spacing: -.01em; }
  p { font-size: 10.5px; line-height: 1.5; margin: 0 0 8px; }
</style></head><body><div class="pg">${body}</div></body></html>`;
}

/** The one-page visual. Landscape, because the headline is a comparison of two numbers. */
function buildVisual() {
  const cards = GROUPS.map(([name, n, toks, why]) => `
    <div class="box"><h3><span class="n">${esc(n)}</span>${esc(name)}</h3>
    <p class="ev">${esc(toks)}</p><p class="w">${esc(why)}</p></div>`).join('');

  const body = `
  <h1>The design layer</h1>
  <p class="sub">A demo spec may now state its own design, and the engine can wear it. D2, merged
  4 Dec 2026.</p>

  <div class="hdr"><b>The measurement that changed the plan.</b> The written diagnosis said the
  engine has 28 design tokens and one of them varies per business. On a PUBLISHED demo,
  <b class="bad">zero</b> varied. <code>app.accent</code> was written by the scaffold, instructed by
  the build prompt and read by the engine's own boot, but was never declared in the closed
  <code>DemoSpecSchema</code>, so Zod stripped it and the store persisted a spec without it. The
  colour was right in the student's folder and wrong on every link anyone shared. Proven by a test
  that failed with <code>Received: undefined</code>, not by reading the code.</div>

  <div class="grid3">${cards}</div>

  <div class="flow">
    <div class="step"><b>1. A spec states</b><span>app.design, or app.accent as shorthand</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>2. The boundary refuses</b><span>any name or value the engine cannot safely draw</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>3. The slot is filled</b><span>after both light :root blocks, before the dark one</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>4. No design, no change</b><span>byte-identical to what shipped before</span></div>
  </div>

  <div class="grid2">
    <div>
      <table><tr><th>Checked</th><th>Result</th></tr>
      <tr><td>Token-vocabulary tests</td><td class="ok">26 passed</td></tr>
      <tr><td>Render tests</td><td class="ok">13 passed</td></tr>
      <tr><td>Store-boundary tests</td><td class="ok">6 passed</td></tr>
      <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3062 passed, 182 suites</td></tr>
      <tr><td>CI checks on PR #4715</td><td class="ok">11 of 11 green</td></tr>
      <tr><td>Mutation check</td><td class="ok">11 of 11 caught</td></tr>
      </table>
      <p style="font-size:9px;margin:7px 0 0;color:${TOKENS.MUTED}">Both vocabularies are CLOSED. A
      custom property is substituted wherever <code>var()</code> appears, so an open name-to-string
      map would be a stylesheet injection point with a feature's name on it.</p>
    </div>
    <div>
      <p style="font-size:9.6px;margin:0 0 4px"><b>Why the slot sits where it sits.</b></p>
      <table><tr><th>Position</th><th>What it buys</th></tr>
      <tr><td>After both light <code>:root</code> blocks</td><td>A stated token beats the engine default</td></tr>
      <tr><td>Before <code>prefers-color-scheme: dark</code></td><td>Dark mode keeps its own coherent theme instead of being handed a light surface by a spec that only thought about one mode</td></tr>
      <tr><td colspan="2" style="padding-top:5px">The 8 tokens dark does not override, the accent
      family and both typefaces, therefore apply in both modes. A brand colour is
      <b>not a lighting condition</b>.</td></tr>
      </table>
      <p style="font-size:9px;margin:6px 0 0;color:${TOKENS.MUTED}">A test asserts the ordering, so
      an edit that moves the slot past the dark block fails rather than silently breaking dark mode
      for every reader.</p>
    </div>
  </div>

  <div style="margin-top:9px">${barChart({
    rows: [
      { label: 'Tokens that varied, before', value: 0, color: SEV.bad },
      { label: 'Tokens a spec may now state', value: 28, color: SEV.ok },
    ],
    max: 28,
    barH: 18,
    labelW: 200,
  })}</div>

  <div class="foot">Colaberry &middot; Session CC-20261204-d3m1 &middot; PR #4715 merged
  <code>8628690cd</code> &middot; every figure here is a recorded test result, not an estimate</div>`;
  return shell('The design layer', body, true);
}

/** The document: the record a reader checks the visual against. */
function buildDocument() {
  const rows = MUTATIONS.map((m) => `<tr><td>${esc(m)}</td><td class="ok">CAUGHT</td></tr>`).join('');
  const body = `
  <h1>D2 verification record</h1>
  <p class="sub">The design layer: make the 28 fixed tokens derivable.
  Session CC-20261204-d3m1 &middot; 4 December 2026</p>

  <h2>What shipped</h2>
  <p>A closed vocabulary of the 28 custom properties the engine's stylesheet actually defines, and a
  closed set of typeface stacks chosen BY NAME from this repo's own table. A spec may state
  <code>app.design</code> as a token-to-value map, or <code>app.accent</code> as shorthand for the
  accent token alone. The store refuses, at <code>persistConnectedDemoSpec</code>, any design naming
  a token the engine does not define or carrying a value it cannot safely draw. The renderer fills a
  slot inside the stylesheet with a <code>:root</code> block, or removes the slot entirely when there
  is no design. Nine SVG rules that hardcoded <code>Inter</code> now follow <code>--body</code>, so
  a stated typeface reaches the chart labels rather than stopping at the HTML.</p>

  <h2>The finding, which was not what the plan said</h2>
  <p>The written diagnosis for this ladder said the engine has 28 design tokens and exactly one of
  them, <code>--accent</code>, varies per business. That was measured on the student's local
  <code>standalone.html</code>, which never meets the contract. On the published route the number is
  <b>zero</b>. <code>app.accent</code> has been written by the scaffold, instructed by the platform
  build prompt and read by the engine's <code>boot()</code> for months, but it was never declared in
  <code>DemoSpecSchema</code>, which is a closed Zod object. Zod strips undeclared keys and
  <code>persistConnectedDemoSpec</code> persists the PARSED spec, so the accent was discarded before
  it was stored. Every demo anyone has ever shared a link to rendered in the engine default.</p>
  <p>This was proven before anything was built on top of it, by a test that failed with
  <code>Received: undefined</code>. The plan document has been corrected to say so rather than left
  reading as though the diagnosis held.</p>
  <p>It is the fourth time the same closed-schema stripping has cost something: <code>kit_version</code>,
  <code>source</code>, the agent roster in D1, and now the accent. D9 was opened to close the class
  rather than keep paying for it one field at a time.</p>

  <h2>What this changes for demos that already exist</h2>
  <p>Declaring the field means every already-published demo will now render in its intended accent
  instead of the engine default. That is a visible change to live demos, flagged in the PR rather
  than discovered later. It is the correct change: the colour the student chose is the colour the
  spec has been carrying all along.</p>

  <h2>Byte-exactness, and why it had to be built</h2>
  <p>The safety property is that a spec stating no design renders exactly what it rendered before
  this layer existed. There was no snapshot, no golden file and nothing anywhere in this area that
  compared the engine's output against a baseline, so "renders the same" was not a claim anything
  could check. It is checked now by RECONSTRUCTING the pre-change engine out of the shipped one,
  which works because the only text this adds to the stylesheet is the slot, and the slot, both
  comment lines and the newline after them, is removed entirely when there is no design. Nothing is
  left behind: no comment, no empty <code>:root</code>, no blank line.</p>

  <h2>Mutation results</h2>
  <p>Each mutation was verified to have changed the file on disk before the suite ran, and the suites
  were passed as separate arguments rather than one <code>a|b</code> pattern, which the shell turns
  into a pipe and which has produced false verdicts on this repo before.</p>
  <table><tr><th>Mutation</th><th>Verdict</th></tr>${rows}</table>

  <h2>Gates</h2>
  <table><tr><th>Gate</th><th>Result</th></tr>
  <tr><td>Token-vocabulary tests</td><td class="ok">26 passed</td></tr>
  <tr><td>Render tests</td><td class="ok">13 passed</td></tr>
  <tr><td>Store-boundary tests</td><td class="ok">6 passed</td></tr>
  <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3062 passed, 32 skipped, 182 suites</td></tr>
  <tr><td>Backend <code>tsc --noEmit</code></td><td class="ok">clean on every file touched</td></tr>
  <tr><td>Both banned-copy ratchets</td><td class="ok">green, 30 tests</td></tr>
  <tr><td>Runbook coverage gate</td><td class="ok">green, row added for the new module</td></tr>
  <tr><td>CI on PR #4715</td><td class="ok">11 of 11 checks green</td></tr>
  <tr><td>Merged</td><td class="ok"><code>8628690cd</code>, 4 Dec 2026</td></tr>
  </table>
  <p style="margin-top:6px">Not verified, and stated rather than smoothed over: nothing here is
  deployed to production. The engine can wear a design as of this ticket; it does not yet CHOOSE
  one, which is D3.</p>

  <h2>Deferred deliberately</h2>
  <p>Density, motion and layout-grammar tokens. The engine defines no such properties today, and
  <code>demoEnginePhone.test.ts</code> asserts thirteen literal CSS rule substrings including exact
  padding, so tokenizing spacing fights that gate for no gain until an archetype actually needs it.
  Adding tokens nothing reads would be dead weight.</p>

  <div class="foot">Colaberry &middot; D2, demo-design ladder &middot; PR ${esc(PR)}</div>`;
  return shell('D2 verification record', body, false);
}

module.exports = { buildVisual, buildDocument };
