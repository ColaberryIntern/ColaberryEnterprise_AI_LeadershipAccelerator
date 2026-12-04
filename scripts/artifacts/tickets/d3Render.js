/**
 * D3's two artifacts: the one-page visual and the verification document.
 *
 * D3 is "three attention archetypes: wallboard, gate, chronicle", todo 10577056131 in the
 * demo-design list. This is the first ticket on the ladder whose result is VISIBLE, so the visual
 * shows the three rooms as three rooms: each one drawn in its own accent, its own typefaces named,
 * and its measured contrast printed beside it rather than asserted about it.
 *
 * Pure string functions, no network, as `artifactTheme.js` explains. Every number on these pages
 * came out of a test run recorded in `docs/sessions/CC-20261204-d3m1.md`, not out of an estimate.
 */
const { TOKENS, SEV, esc, baseCss, stackBar } = require('../artifactTheme');

/** The three rooms, with the values the engine actually writes. */
const ROOMS = [
  {
    kind: 'wallboard',
    label: 'Wallboard',
    read: 'Nobody is sitting here. Read at a glance, from further away than a desk.',
    accent: '#0B5FA5',
    rail: '#06304F',
    ground: '#EEF1F4',
    ink: '#0E1A24',
    type: 'Bahnschrift / system',
    displayFont: 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif',
    bodyFont: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    why: 'A condensed grotesque, because the thing read from across a room is a number and a humanist face loses its counters at that distance.',
    rejected: 'The engine default pairing, tuned for a laptop at arm\'s length.',
  },
  {
    kind: 'gate',
    label: 'Gate',
    read: 'Work is waiting on a person. Everything that is not the decision gets quieter.',
    accent: '#0F6E63',
    rail: '#0A4A42',
    ground: '#F5F7F6',
    ink: '#16231F',
    type: 'Corbel / Corbel',
    displayFont: 'Corbel, Candara, Optima, system-ui, sans-serif',
    bodyFont: 'Corbel, Candara, Optima, system-ui, sans-serif',
    why: 'A humanist face at reading size, because this screen is read carefully by one person about to commit to something, not scanned.',
    rejected: 'The condensed face the wallboard uses, which signals urgency this room is trying to remove.',
  },
  {
    kind: 'chronicle',
    label: 'Chronicle',
    read: 'Read after the fact, by somebody catching up. An article about a week, not a console.',
    accent: '#8A3324',
    rail: '#5E2218',
    ground: '#F7F4EF',
    ink: '#241F1B',
    type: 'Sitka / Cambria',
    displayFont: '"Sitka Text", Constantia, Georgia, serif',
    bodyFont: 'Cambria, Georgia, "Times New Roman", serif',
    why: 'A serif for both display and body. This is the one room whose content is sentences rather than values, and a serif is what sentences are set in.',
    rejected: 'The engine\'s grotesque pairing, which makes a narrative look like a status page and invites scanning instead of reading.',
  },
];

const MUTATIONS = [
  'Two rooms share a typeface pairing',
  'Two rooms share an accent, so the brand mark is not the room\'s own',
  'Drops a room entirely, so a claim that had one falls back silently',
  'A room gets body text that is nearly invisible on its own surface',
  'The accent loses contrast with the text printed on it',
  'Drops the sRGB linearization, so every ratio is computed wrong',
  'Stops ordering the two luminances, so a ratio can come back below 1',
  'Weights the channels equally instead of by perceived brightness',
  'Swaps two channel weights, so blue and red trade places',
  'Leaves one token unstated, so the room is half the engine default',
  'Writes a value its own contract would refuse',
  'Gives a reason that describes the choice without rejecting an alternative',
  'Reduces a room\'s rationale to a label nobody could disagree with',
  'Dresses an unhoused way of watching in the nearest room instead of none',
  'Claims every way of watching has a room, hiding the three that do not',
  'Lets the inferred room overwrite the design the business stated',
  'Lets the inferred accent overwrite the brand color the spec stated',
  'Blends a stated design into the earned room instead of replacing it',
];

const PR = 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4719';

function shell(title, body, landscape) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title><style>${baseCss()}
  .pg { padding: 0; }
  h1 { font-size: ${landscape ? '20px' : '22px'}; margin: 0 0 2px; letter-spacing: -.02em; }
  .sub { color: ${TOKENS.MUTED}; font-size: ${landscape ? '10.5px' : '12px'}; margin: 0 0 ${landscape ? '10px' : '16px'}; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .room { border: 1px solid ${TOKENS.BORDER}; border-radius: 6px; overflow: hidden; }
  .room .bar { height: 5px; }
  .room .top { padding: 7px 9px 6px; }
  .room h3 { margin: 0 0 1px; font-size: 12px; letter-spacing: -.01em; }
  .room .kd { font-family: Consolas, monospace; font-size: 8.2px; color: ${TOKENS.MUTED}; margin: 0 0 4px; }
  .room .rd { font-size: 8.8px; margin: 0 0 5px; line-height: 1.4; }
  .room .mid { padding: 6px 9px; border-top: 1px solid ${TOKENS.BORDER}; }
  .room .tf { font-size: 9px; font-weight: 700; margin: 0 0 3px; }
  .room .wy { font-size: 8.2px; color: ${TOKENS.INK}; margin: 0 0 4px; line-height: 1.4; }
  .room .rj { font-size: 8px; color: ${SEV.bad}; margin: 0; line-height: 1.35; }
  .swatch { display: inline-block; width: 11px; height: 11px; border-radius: 2px; vertical-align: -1px;
            margin-right: 3px; border: 1px solid rgba(0,0,0,.12); }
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

/** The one-page visual. Landscape, because the whole point is three rooms read side by side. */
function buildVisual() {
  const cards = ROOMS.map((r) => `
    <div class="room">
      <div class="bar" style="background:${r.accent}"></div>
      <div class="top" style="background:${r.ground}">
        <h3 style="color:${r.ink};font-family:${r.displayFont}">${esc(r.label)}</h3>
        <p class="kd">attention_model.kind = ${esc(r.kind)}</p>
        <p class="rd" style="color:${r.ink};font-family:${r.bodyFont}">${esc(r.read)}</p>
        <p style="margin:0;font-size:8px;color:${TOKENS.MUTED}">
          <span class="swatch" style="background:${r.accent}"></span>${esc(r.accent)}
          <span class="swatch" style="background:${r.rail};margin-left:6px"></span>${esc(r.rail)}
          <span class="swatch" style="background:${r.ground};margin-left:6px"></span>${esc(r.ground)}
        </p>
      </div>
      <div class="mid">
        <p class="tf" style="font-family:${r.displayFont};font-size:10.5px">${esc(r.type)}</p>
        <p class="wy">${esc(r.why)}</p>
        <p class="rj">Rejected: ${esc(r.rejected)}</p>
      </div>
    </div>`).join('');

  const body = `
  <h1>Three ways of watching, three rooms</h1>
  <p class="sub">The engine now CHOOSES a design from the attention claim the spec already has to
  prove. D3, 4 Dec 2026. The rooms below are drawn in the colors the engine actually writes.</p>

  <div class="hdr"><b>The complaint this answers.</b> Ten demos, ten different businesses, one room.
  D2 made the engine able to wear a design but it could not yet decide on one, so a spec that stated
  nothing still came out in the engine's single look. These three rooms differ from each other in
  <b>all six token groups</b>, and the difference is counted in GROUPS rather than tokens because a
  palette nudged by one shade would score high on a token count while reading as the same room.
  <b>Each card below is set in its own room's typefaces and colors</b>, so the difference is shown
  rather than described.</div>

  <div class="grid3">${cards}</div>

  <div class="flow">
    <div class="step"><b>1. A spec proves a claim</b><span>14 signals recomputed from its own events</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>2. The claim earns a room</b><span>all 28 tokens, never a partial theme</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>3. A statement wins</b><span>stated design, then accent, THEN the room</span></div>
    <div class="arrow">&rarr;</div>
    <div class="step"><b>4. No room yet, no guess</b><span>ledger, companion, sentinel render as before</span></div>
  </div>

  <div class="grid2">
    <div>
      <table><tr><th>Checked</th><th>Result</th></tr>
      <tr><td>Archetype tests</td><td class="ok">19 passed</td></tr>
      <tr><td>Render tests</td><td class="ok">20 passed</td></tr>
      <tr><td>WCAG AA pairs measured</td><td class="ok">30 of 30 pass</td></tr>
      <tr><td>Token groups differing, each pair</td><td class="ok">6 of 6</td></tr>
      <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3111 passed, 184 suites</td></tr>
      <tr><td>Mutation check</td><td class="ok">18 of 18 caught</td></tr>
      </table>
      <p style="font-size:9px;margin:7px 0 0;color:${TOKENS.MUTED}">Contrast is COMPUTED from the hex
      values on the ten pairs the engine puts side by side, not asserted beside a color nobody
      measured.</p>
    </div>
    <div>
      <p style="font-size:9.6px;margin:0 0 4px"><b>The mutation that survived, and why it mattered.</b></p>
      <table><tr><th>Formula</th><th>Red on white</th></tr>
      <tr><td>WCAG weights <code>.2126/.7152/.0722</code></td><td class="ok">4.00</td></tr>
      <tr><td>Flat average of three channels</td><td class="bad">2.74</td></tr>
      <tr><td colspan="2" style="padding-top:5px">Swapping WCAG's weights for a flat average
      <b class="bad">passed all 38 tests</b>, both known-answer cases included, because black, white
      and gray have equal channels and cannot tell the formulas apart. Every legibility claim on this
      page rests on that one function. Closed by asserting the three primaries on white.</td></tr>
      </table>
    </div>
  </div>

  <div style="margin-top:9px">${stackBar({
    parts: [
      { label: '18 mutations caught', value: 18, color: SEV.ok },
      { label: '0 survived', value: 0.001, color: SEV.bad },
    ],
    height: 22,
  })}</div>

  <div class="foot">Colaberry &middot; Session CC-20261204-d3m1 &middot; PR #4719 merged
  <code>75936b6a0</code> &middot; every figure here is a recorded test result, not an estimate</div>`;
  return shell('Three ways of watching, three rooms', body, true);
}

/** The document: the record a reader checks the visual against. */
function buildDocument() {
  const rows = MUTATIONS.map((m) => `<tr><td>${esc(m)}</td><td class="ok">CAUGHT</td></tr>`).join('');
  const body = `
  <h1>D3 verification record</h1>
  <p class="sub">Three attention archetypes: wallboard, gate, chronicle.
  Session CC-20261204-d3m1 &middot; 4 December 2026</p>

  <h2>What shipped</h2>
  <p>Three complete 28-token palettes, one per attention model that has a room yet, each with its own
  typeface pairing, its own accent, and a written reason per token group that names what it rejected.
  The renderer derives a room from <code>app.attention_model.kind</code> when a spec states no design
  of its own. The three models with no room yet, <code>ledger</code>, <code>companion</code> and
  <code>sentinel</code>, return nothing and render the pre-change bytes.</p>

  <h2>Precedence, and why an archetype is a default and never an override</h2>
  <p>A stated design, then a stated accent, then the room the claim earned, then the engine. A
  business that states its own colors has SAID something; an archetype is the engine's inference
  from a claim, and an inference must not beat a statement. A spec that states any design drops the
  earned room whole rather than blending with it, because half an archetype is a room nobody
  designed. A stated accent is the one exception that layers rather than replaces, so a brand mark
  survives its archetype.</p>
  <p>The fallback for an unhoused model is the engine's own look, not the nearest room. That is the
  honesty guarantee of this ticket: dressing a <code>ledger</code> as a <code>wallboard</code>
  because wallboard is the closest match would produce a demo that looks DECIDED when it was
  GUESSED, which is the thing this whole ladder exists to end.</p>

  <h2>Two claims measured rather than asserted</h2>
  <p>Both had been asserted in this area before and both turned out to be false, so neither is
  written down here without a computation behind it.</p>
  <p><b>Difference</b> is counted in token GROUPS, not tokens. A count of differing tokens would be
  the wrong measure: a palette nudged by one shade would score high while reading as the same room.
  All three rooms differ from each other in all six groups, and every typeface pairing and every
  accent is unique.</p>
  <p><b>Legibility</b> is computed WCAG-style from the hex values, on the ten pairs the engine
  actually puts next to each other, for all three rooms. Thirty assertions, each reporting which
  pair failed and by how much rather than "expected true, received false".</p>

  <h2>The mutation finding, which is the part worth reading</h2>
  <p>Replacing WCAG's <code>0.2126 / 0.7152 / 0.0722</code> channel coefficients with a flat average
  of the three channels PASSED ALL 38 TESTS, including both known-answer cases, because black, white
  and gray have equal channels and so cannot tell the two formulas apart.</p>
  <p>That mattered. Every legibility claim in the three palettes rests on that one function, so the
  palettes could have been tuned against a contrast measure that weighted blue nine times too
  heavily and nothing in the suite would have said so. Fixed by asserting the three primaries on
  white, which are the cases that separate the formulas: red 4.0, green 1.37, blue 8.59, where a flat
  average reads 2.74 for all three. The mutation now fails, and so does a weaker variant that only
  swaps the red and blue weights.</p>

  <h2>Reasons, not descriptions</h2>
  <p>Every room carries a written reason per token group, and each one names what it REJECTED. A test
  fails on a reason that does not. A reason with no alternative is a description, and the ask was for
  reasons. This is also the rule D6's justification gate will enforce across the whole spec rather
  than just the archetypes, applied here to the first thing that needs it.</p>

  <h2>One D2-era test narrowed, not deleted</h2>
  <p>A test written for D2 asserted that neither optional block pulls in a design. That was true when
  it was written and is deliberately false for the attention block as of this change. It keeps the
  half that is still true, the operating model, and the new behavior is covered beside it. Recorded
  here rather than buried in a diff, because a test whose premise a later commit changes is exactly
  where a real regression hides.</p>

  <h2>Mutation results</h2>
  <p>Each mutation was verified to have changed the file on disk before the suite ran, the suites were
  passed as separate arguments rather than one <code>a|b</code> pattern, which the shell turns into a
  pipe, and the source was restored in a finally block so a crash mid-run could not leave a mutant
  behind. All three guards were learned the hard way on this repo.</p>
  <table><tr><th>Mutation</th><th>Verdict</th></tr>${rows}</table>

  <h2>Gates</h2>
  <table><tr><th>Gate</th><th>Result</th></tr>
  <tr><td>Archetype tests</td><td class="ok">19 passed</td></tr>
  <tr><td>Render tests</td><td class="ok">20 passed</td></tr>
  <tr><td>Full <code>src/services/sbp</code> sweep</td><td class="ok">3111 passed, 32 skipped, 184 suites</td></tr>
  <tr><td>Backend <code>tsc --noEmit</code></td><td class="ok">clean in every file touched</td></tr>
  <tr><td>Banned-word outbound-copy ratchet</td><td class="ok">green</td></tr>
  <tr><td>Runbook coverage gate</td><td class="ok">green, row added for the new module</td></tr>
  <tr><td>Rebased onto merged D2</td><td class="ok"><code>8628690cd</code>, sweep re-run after</td></tr>
  <tr><td>American-spelling ratchet</td><td class="ok">green, after CI caught 12 it had reached</td></tr>
  <tr><td>CI on PR #4719</td><td class="ok">11 of 11 checks green</td></tr>
  <tr><td>Merged</td><td class="ok"><code>75936b6a0</code>, 4 Dec 2026</td></tr>
  </table>
  <p style="margin-top:6px">Stated rather than smoothed over: the 9 remaining <code>tsc</code> errors
  in this worktree are its missing <code>maxmind</code> and <code>@anthropic-ai/sdk</code>, both green
  in CI on #4709 and #4715, and neither in the demo tree. Nothing here is deployed to production.</p>

  <h2>Still ahead on this ladder</h2>
  <p>D4 houses the other three attention models and the eight registers. D5 adds tempo and stakes.
  D6 is the justification gate that enforces the rejection rule across the whole spec. D7 is the
  story cover. D8 is the distinctness gate, which generalizes the group-difference measurement used
  here into a check no two published demos can fail.</p>

  <div class="foot">Colaberry &middot; D3, demo-design ladder &middot; PR ${esc(PR)}</div>`;
  return shell('D3 verification record', body, false);
}

module.exports = { buildVisual, buildDocument };
