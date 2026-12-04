/**
 * D1's two artifacts: the one-page visual and the verification document.
 *
 * D1 is "the attention claim: how the human watches the agents, as evidence not opinion", todo
 * 10577056086 in the demo-design list. Nothing it shipped is visible in a demo, deliberately, so
 * the visual has to show the MECHANISM rather than a screenshot: what a spec may claim, what it has
 * to pay with, and where the refusal happens.
 *
 * Pure string functions, no network, as `artifactTheme.js` explains. Every number on these pages
 * came out of a test run recorded in `docs/sessions/CC-20261204-d3m1.md`, not out of an estimate.
 */
const { TOKENS, SEV, esc, baseCss, stackBar } = require('../artifactTheme');

const MODELS = [
  ['Wallboard', 'Is anything stuck?', 'no_approvals, agents_autonomous'],
  ['Gate', 'What needs me?', 'approvals_present, agents_stop'],
  ['Ledger', 'What happened, exactly?', 'causal_reasons, policy_bound'],
  ['Companion', 'Where are we, together?', 'interleaved_turns, human_acts'],
  ['Sentinel', 'Is it still safe?', 'agents_autonomous, some_irreversible'],
  ['Chronicle', 'What changed since I left?', 'long_gaps, causal_reasons'],
];

const MUTATIONS = [
  'Trusts a cited signal instead of recomputing it',
  "Drops a kind's own requirements when the claim stays quiet",
  'Measures tempo by the mean instead of the median',
  'Pairs turns across different work items',
  'Counts human actions instead of their share',
  'Calls a stream a story when only SOME actions carry a reason',
  'Reads the actor field by the name a person reaches for',
  'Reads the reason field by the name a person reaches for',
  'Calls a held high-tier action autonomous anyway',
  'Forgets that called-off work is work that stopped',
  'Accepts a signal this engine cannot check',
  'Writes the spec instead of refusing an unproven claim',
];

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
  .q { color: ${TOKENS.CHERRY_DEEP}; font-size: 9.5px; font-style: italic; margin: 0 0 3px; }
  .ev { color: ${TOKENS.MUTED}; font-size: 8.4px; font-family: Consolas, monospace; margin: 0; }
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

/** The one-page visual. Landscape, because the six models want to be read across, not down. */
function buildVisual() {
  const cards = MODELS.map(([name, q, ev]) => `
    <div class="box"><h3>${esc(name)}</h3><p class="q">&ldquo;${esc(q)}&rdquo;</p>
    <p class="ev">needs ${esc(ev)}</p></div>`).join('');

  const body = `
  <h1>The attention claim</h1>
  <p class="sub">A demo spec may now state HOW ITS PEOPLE WATCH THEIR AGENTS, and it has to pay for
  the claim with its own events. D1, shipped 4 Dec 2026.</p>

  <div class="hdr"><b>Why this exists.</b> The engine has 28 design tokens and the two typefaces are
  written into the stylesheet, so every demo wears the same clothes. A design needs something to
  follow, and a palette is not it. This is the thing it follows.</div>

  <div class="grid3">${cards}</div>

  <div class="flow">
    <div class="step"><b>1. A spec claims</b><span>kind, why, and the signals it cites</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>2. The engine recomputes</b><span>all 14 signals from the spec's OWN events</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>3. A false citation is refused</b><span>at persistConnectedDemoSpec, signal named</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>4. No claim, no change</b><span>a spec without one renders as always</span></div>
  </div>

  <div class="grid2">
    <div>
      <table><tr><th>Checked</th><th>Result</th></tr>
      <tr><td>Unit tests</td><td class="ok">26 passed</td></tr>
      <tr><td>Store-boundary tests</td><td class="ok">5 passed</td></tr>
      <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3022 passed, 179 suites</td></tr>
      <tr><td>CI checks on PR #4709</td><td class="ok">12 of 12 green</td></tr>
      <tr><td>Mutation check</td><td class="ok">12 of 12 caught</td></tr>
      </table>
      <p style="font-size:9px;margin:7px 0 0;color:${TOKENS.MUTED}">Stricter than its operating-model
      sibling on purpose: there a citation has to RESOLVE, here it has to HOLD.</p>
    </div>
    <div>
      <p style="font-size:9.6px;margin:0 0 4px"><b>Two bugs the contract caught, not review.</b>
      Both would have shipped silent.</p>
      <table><tr><th>What the code read</th><th>What the contract calls it</th></tr>
      <tr><td><code>reason</code></td><td><code>reason_summary</code></td></tr>
      <tr><td><code>actor.kind</code></td><td><code>actor.type</code></td></tr>
      <tr><td colspan="2" style="padding-top:5px">An agent roster that <b class="bad">does not exist</b>:
      the schema is closed and has no <code>agents</code> key, so every <code>gate</code> and
      <code>sentinel</code> claim would have been refused forever.</td></tr>
      </table>
    </div>
  </div>

  <div style="margin-top:9px">${stackBar({
    parts: [
      { label: '12 mutations caught', value: 12, color: SEV.ok },
      { label: '0 survived', value: 0.001, color: SEV.bad },
    ],
    height: 22,
  })}</div>

  <div class="foot">Colaberry &middot; Session CC-20261204-d3m1 &middot; PR #4709 merged
  <code>e815d6be0</code> &middot; every figure here is a recorded test result, not an estimate</div>`;
  return shell('The attention claim', body, true);
}

/** The document: the record a reader checks the visual against. */
function buildDocument() {
  const rows = MUTATIONS.map((m) => `<tr><td>${esc(m)}</td><td class="ok">CAUGHT</td></tr>`).join('');
  const body = `
  <h1>D1 verification record</h1>
  <p class="sub">The attention claim: how the human watches the agents, as evidence not opinion.
  Session CC-20261204-d3m1 &middot; 4 December 2026</p>

  <h2>What shipped</h2>
  <p>A closed vocabulary of six attention models, carried in the spec as the additive optional
  <code>app.attention_model</code> with <code>kind</code>, <code>why</code> and
  <code>evidence[]</code>. <code>validateAttentionModel</code> recomputes fourteen behavioral
  signals from the spec's own events and refuses any claim citing one that is false. Guarded at
  <code>persistConnectedDemoSpec</code>, beside the operating-model guard. A spec with no claim is
  written unchanged, and nothing in a demo looks different yet, which is deliberate.</p>

  <h2>Why the bar is higher than its sibling's</h2>
  <p><code>validateOperatingModel</code> asks whether a citation RESOLVES: does this entity, does
  this field exist. That is the right bar for a claim about structure. It is too low here, because
  these claims are about behavior and a path that resolves can still describe a business that does
  not behave that way. So the evidence is a closed set of signals and the validator does not take
  the claim's word for any of them. A spec cannot claim <code>gate</code> because somebody wrote
  &ldquo;approvals&rdquo; in a sentence; it can claim it only when events in it actually wait on a
  person.</p>

  <h2>Two defects the contract caught</h2>
  <p>Neither was found by review. Both would have shipped silent, and both are recorded here
  because the mechanism that caught them is worth more than the fixes.</p>
  <p><b>1. Field names.</b> The module read <code>reason</code> and <code>actor.kind</code>. The
  contract spells them <code>reason_summary</code> and <code>actor.type</code>. Every actor and
  storytelling signal would have been false, because an absent field reads as &ldquo;no humans
  here&rdquo; rather than as an error.</p>
  <p><b>2. An agent roster that does not survive a parse.</b> The module took
  <code>agents[].autonomy</code> as evidence. <code>DemoSpecSchema</code> is a closed object with no
  <code>agents</code> key, so Zod strips it and the store validates a spec that does not have one.
  <code>agents_stop</code> could never be true, so every <code>gate</code> and
  <code>sentinel</code> claim would have been refused forever, with a message blaming the business
  rather than the reader. Both signals now come from the events, which is also what the contract
  says in its own words: &ldquo;Autonomy is attached to an ACTION, never to an agent as a
  personality trait.&rdquo; The same stripping had already bitten <code>kit_version</code> and
  <code>source</code>.</p>

  <h2>Mutation results</h2>
  <p>Each mutation was verified to have changed the file on disk before the suite ran, and the
  suites were passed as separate arguments rather than one <code>a|b</code> pattern, which the
  shell turns into a pipe and which has produced false verdicts on this repo before.</p>
  <table><tr><th>Mutation</th><th>Verdict</th></tr>${rows}</table>

  <h2>Gates</h2>
  <table><tr><th>Gate</th><th>Result</th></tr>
  <tr><td>Unit tests</td><td class="ok">26 passed</td></tr>
  <tr><td>Store-boundary tests</td><td class="ok">5 passed</td></tr>
  <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3022 passed, 32 skipped, 179 suites</td></tr>
  <tr><td>Backend <code>tsc --noEmit</code></td><td class="ok">clean on every file touched</td></tr>
  <tr><td>Banned-word outbound-copy ratchet</td><td class="ok">green</td></tr>
  <tr><td>Runbook coverage gate</td><td class="ok">green, row added for the new module</td></tr>
  <tr><td>CI on PR #4709</td><td class="ok">12 of 12 checks green</td></tr>
  <tr><td>Merged</td><td class="ok"><code>e815d6be0</code>, 4 Dec 2026</td></tr>
  </table>
  <p style="margin-top:6px">Not verified, and stated rather than smoothed over: nothing here is
  deployed to production, and no demo's appearance changes from this ticket.</p>

  <div class="foot">Colaberry &middot; D1, demo-design ladder &middot; PR
  https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4709</div>`;
  return shell('D1 verification record', body, false);
}

module.exports = { buildVisual, buildDocument };
