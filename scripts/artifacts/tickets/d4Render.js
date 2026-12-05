/**
 * D4's two artifacts: the one-page visual and the verification document.
 *
 * D4 is "the other three attention archetypes, plus eight registers", todo 10577056151 in the
 * demo-design list. D3's visual had one job, showing that three rooms are three rooms. This one
 * has a harder job: showing that there are now TWO axes, which a row of swatches cannot do. So the
 * hero is a 2x2 composition matrix. Reading across it, the trade changes and the room holds.
 * Reading down it, the room changes and the trade holds. Four cells, each drawn in the tokens the
 * engine actually composes for that pair.
 *
 * Pure string functions, no network, as `artifactTheme.js` explains. Every value below was
 * extracted mechanically from `designRegisters.ts`, `designArchetypes.ts` and `designTokens.ts`
 * rather than retyped, and every number came out of a test run recorded in
 * `docs/sessions/CC-20261204-d3m1.md`.
 */
const { TOKENS, SEV, esc, baseCss } = require('../artifactTheme');

/** The repo's own stacks, by name, so a cell is set in the face the engine would write. */
const STACKS = {
  grotesk_display: '"Space Grotesk", Inter, system-ui, sans-serif',
  inter_body: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif',
  bahnschrift: 'Bahnschrift, "DIN Alternate", "Segoe UI", system-ui, sans-serif',
  corbel: 'Corbel, Candara, Optima, system-ui, sans-serif',
  constantia: 'Constantia, "Iowan Old Style", Georgia, serif',
  cambria: 'Cambria, Georgia, "Times New Roman", serif',
  sitka: '"Sitka Text", Constantia, Georgia, serif',
  trebuchet: '"Trebuchet MS", Candara, system-ui, sans-serif',
  consolas: 'Consolas, "SF Mono", "Cascadia Mono", ui-monospace, monospace',
  system: 'system-ui, -apple-system, "Segoe UI", sans-serif',
};

/**
 * The six rooms. The last three are new in D4; the first three shipped in D3.
 *
 * The two used in the hero matrix carry their full token set, because the matrix has to show what
 * a ROOM still owns once a trade has taken the typefaces and the accent family off it: the
 * surfaces, the status tones, and the chart grid. Those are the quiet half on purpose, so the
 * matrix prints their hex values rather than hoping two near-whites read as different.
 */
const ROOMS = [
  { kind: 'wallboard', label: 'Wallboard', isNew: false, ground: '#EEF1F4', ink: '#0E1A24', muted: '#44535F',
    wash: '#E4E9EE', line: '#CBD5DD', grid: '#DEE5EB', now: '#9A5308',
    tones: [['ok', '#E3F0E6', '#19551D'], ['att', '#FCF0DF', '#6B3A05'], ['bad', '#FDECEA', '#8C1D18'], ['live', '#E6EEFA', '#10367A']],
    read: 'Nobody is sitting here. Read at a glance, from further than a desk.' },
  { kind: 'gate', label: 'Gate', isNew: false, ground: '#F5F7F6', ink: '#16231F', muted: '#5C6B66',
    read: 'Work is waiting on a person. Everything that is not the decision gets quieter.' },
  { kind: 'chronicle', label: 'Chronicle', isNew: false, ground: '#F7F4EF', ink: '#241F1B', muted: '#655C54',
    read: 'Read after the fact, by somebody catching up. An article about a week.' },
  { kind: 'ledger', label: 'Ledger', isNew: true, ground: '#F4F4F7', ink: '#1A1A22', muted: '#4E4E5C',
    wash: '#E9E9F0', line: '#D4D4DF', grid: '#CFCFDA', now: '#7A5200',
    tones: [['ok', '#E8EFE9', '#1F5128'], ['att', '#F6EFDE', '#5A3C00'], ['bad', '#F8EBEA', '#86201B'], ['live', '#E8EAF6', '#26307A']],
    read: 'Every row is a record that has to reconcile. Nothing decorative, figures aligned.',
    why: 'Near-black instead of a hue, because a ledger that tints its own chrome implies a judgment it has not made. Rejected: any saturated accent, which would make one column look more important than the others.' },
  { kind: 'companion', label: 'Companion', isNew: true, ground: '#FAF6F7', ink: '#241B1F', muted: '#6A5A60',
    read: 'One person and one agent, working side by side. A conversation, not a console.',
    why: 'A warm mid-tone and a rounder face, because this is the one room with a second party in it. Rejected: the cool grays every other room uses, which read as infrastructure rather than company.' },
  { kind: 'sentinel', label: 'Sentinel', isNew: true, ground: '#F1F3F5', ink: '#13181D', muted: '#5A6672',
    read: 'Mostly nothing happens, and that is the point. Watched so an exception cannot pass.',
    why: 'A desaturated steel blue, so the status tones are the only saturated thing on the page and an alert cannot be mistaken for chrome. Rejected: a brighter accent, which competes with the one signal this room exists to carry.' },
];

/** The eight trades, with the seven tokens each one sets. */
const TRADES = [
  { kind: 'clinical', label: 'Clinical', accent: '#15707F', rail: '#0B4B56', display: 'corbel', body: 'corbel',
    type: 'Corbel / Corbel', note: 'Humanist both ways. Clinical text is read carefully by somebody who may be about to act on it.' },
  { kind: 'civic', label: 'Civic', accent: '#1E3A8A', rail: '#13265C', display: 'corbel', body: 'inter_body',
    type: 'Corbel / Inter', note: 'Institutional blue, the one hue a resident already reads as the record rather than the vendor.' },
  { kind: 'industrial', label: 'Industrial', accent: '#B4530A', rail: '#733405', display: 'bahnschrift', body: 'system',
    type: 'Bahnschrift / system', note: 'Safety orange, because on a plant floor that color already means attend to this.' },
  { kind: 'financial', label: 'Financial', accent: '#14532D', rail: '#0B351C', display: 'constantia', body: 'consolas',
    type: 'Constantia / Consolas', note: 'A serif over a monospace body, because the body is figures that have to line up under each other.' },
  { kind: 'legal', label: 'Legal', accent: '#6B2737', rail: '#431722', display: 'constantia', body: 'cambria',
    type: 'Constantia / Cambria', note: 'Serif throughout. The only trade here whose work product is sentences a court may read.' },
  { kind: 'logistics', label: 'Logistics', accent: '#A21CAF', rail: '#6B117A', display: 'bahnschrift', body: 'consolas',
    type: 'Bahnschrift / Consolas', note: 'Magenta chosen AGAINST the map it is read beside: blue is water, green is parkland, amber is congestion.' },
  { kind: 'hospitality', label: 'Hospitality', accent: '#6D4C2F', rail: '#452D18', display: 'trebuchet', body: 'inter_body',
    type: 'Trebuchet / Inter', note: 'A warm brown and a rounder face, because the subject is a person who is a guest, not a ticket.' },
  { kind: 'field', label: 'Field', accent: '#5B6E1F', rail: '#3A4712', display: 'trebuchet', body: 'system',
    type: 'Trebuchet / system', note: 'Olive, legible outdoors in daylight, where this screen is actually held.' },
];

/** The hero: the same two rooms under the same two trades, so both axes are visibly live. */
const MATRIX = [
  { room: 'wallboard', trade: 'clinical', caption: 'A ward board read from the corridor' },
  { room: 'wallboard', trade: 'logistics', caption: 'A dock board read from the yard' },
  { room: 'ledger', trade: 'clinical', caption: 'A billing reconciliation, row by row' },
  { room: 'ledger', trade: 'logistics', caption: 'A freight settlement, row by row' },
];

/** The token partition, which is the claim D8 will enforce. Three states, not two. */
const PARTITION = [
  ['type', 'display, body', 'the trade, wholly', 'trade'],
  ['brand', 'accent, accent-ink, rail, demo', 'shared: the trade takes the accent family, the room keeps demo', 'shared'],
  ['surface', 'ground, surface, wash, line', 'the room, wholly', 'room'],
  ['text', 'ink, muted', 'the room, wholly', 'room'],
  ['status', '10 tokens', 'the room, wholly', 'room'],
  ['chart', 'series, series-soft, grid, now, chart-ink, chart-muted', 'shared: the trade takes the series, the room keeps the grid, the now-line and the chart text', 'shared'],
];

/** The 14 deliberate breaks, in the order they were run. */
const MUTATIONS = [
  ['One marker is enough, so a single noun proves a trade', 'caught', ''],
  ['One source is enough, so one sentence proves a trade', 'caught', ''],
  ['Substring match instead of whole word', 'caught', ''],
  ['Punctuation stops separating words', 'caught', ''],
  ['The systems evidence source goes dead', 'caught', ''],
  ['Two trades share an accent', 'caught', ''],
  ['Two trades share a typeface pairing', 'caught', ''],
  ['The trade takes the demo badge too', 'caught', ''],
  ['The boundary stops refusing anything', 'caught', ''],
  ['Two rooms share an accent', 'caught', ''],
  ['A stated design no longer drops the earned room', 'caught', ''],
  ['Flat channel weights in the contrast function', 'caught', ''],
  ['Read the claim’s own prose as evidence', 'survived',
    'The test that looked like it covered this was refusing on the SOURCE COUNT, because every stuffed marker landed in one place. It proved the prose cannot prove a claim alone, not that the prose is never read.'],
  ['The trade applies with no earned room under it', 'survived',
    'Nothing held the rule at all. A register sets seven tokens, so over the engine default the page wears one trade’s typefaces on stock surfaces, which is the half-dressed room the ladder exists to stop.'],
];

const PR = 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4725';

const room = (k) => ROOMS.find((r) => r.kind === k);
const trade = (k) => TRADES.find((t) => t.kind === k);

function shell(title, body, landscape) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(title)}</title><style>${baseCss()}
  .pg { padding: 0; }
  h1 { font-size: ${landscape ? '20px' : '22px'}; margin: 0 0 2px; letter-spacing: -.02em; }
  h2 { font-size: ${landscape ? '11.5px' : '13px'}; margin: ${landscape ? '7px 0 3px' : '16px 0 5px'}; letter-spacing: -.01em; }
  .sub { color: ${TOKENS.MUTED}; font-size: ${landscape ? '10.5px' : '12px'}; margin: 0 0 ${landscape ? '8px' : '16px'}; }
  p { font-size: ${landscape ? '9.6px' : '10.5px'}; line-height: 1.5; margin: 0 0 8px; }
  .hdr { background: ${TOKENS.CHERRY_BG}; border-left: 3px solid ${TOKENS.CHERRY_DEEP}; padding: 6px 9px;
         border-radius: 4px; margin: 0 0 7px; font-size: ${landscape ? '9.4px' : '10px'}; line-height: 1.45; }
  .mx { display: grid; grid-template-columns: 58px 1fr 1fr; gap: 6px; align-items: stretch; }
  .axl { font-size: 8px; text-transform: uppercase; letter-spacing: .05em; color: ${TOKENS.MUTED};
         display: flex; align-items: center; justify-content: flex-end; text-align: right; line-height: 1.3; }
  .axt { font-size: 8.6px; text-transform: uppercase; letter-spacing: .05em; color: ${TOKENS.MUTED};
         text-align: center; padding-bottom: 1px; }
  .cell { border: 1px solid ${TOKENS.BORDER}; border-radius: 6px; overflow: hidden; }
  .cell .bar { height: 14px; display: flex; align-items: center; padding: 0 6px; }
  .cell .bar span { font-size: 7.4px; color: #fff; letter-spacing: .04em; font-family: Consolas, monospace; }
  .cell .in { padding: 6px 9px 6px; }
  .cell h3 { margin: 0 0 2px; font-size: 13px; letter-spacing: -.01em; }
  .cell .cap { font-size: 8.6px; margin: 0 0 5px; line-height: 1.4; }
  .cell .kv { font-size: 7.4px; font-family: Consolas, monospace; margin: 0; line-height: 1.55; }
  .cell .chart { position: relative; height: 21px; margin: 5px 0 4px; border: 1px solid; border-radius: 3px; overflow: hidden; }
  .cell .chart .g { position: absolute; left: 0; right: 0; border-top: 1px solid; display: block; }
  .cell .chart .g:nth-of-type(1) { top: 33%; }
  .cell .chart .g:nth-of-type(2) { top: 66%; }
  .cell .chart .s { position: absolute; bottom: 0; left: 16%; width: 13%; border-radius: 1px 1px 0 0; display: block; }
  .cell .chart .n { position: absolute; top: 0; bottom: 0; left: 72%; width: 1.5px; display: block; }
  .cell .chips { margin: 0 0 4px; }
  .cell .chip { display: inline-block; font-size: 7px; padding: 1px 4px; border-radius: 3px;
                border: 1px solid; margin-right: 3px; font-family: Consolas, monospace; }
  .sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; vertical-align: -1px;
        margin-right: 3px; border: 1px solid rgba(0,0,0,.14); }
  .trades { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
  .tr { border: 1px solid ${TOKENS.BORDER}; border-radius: 5px; padding: 4px 7px 5px; }
  .tr b { display: block; font-size: 10.5px; letter-spacing: -.01em; margin-bottom: 1px; }
  .tr .tf { font-size: 8.4px; margin: 0 0 3px; }
  .tr .nt { font-size: 7.6px; color: ${TOKENS.MUTED}; margin: 0; line-height: 1.4; }
  .rooms { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .rm { border: 1px solid ${TOKENS.BORDER}; border-radius: 5px; overflow: hidden; }
  .rm .t { padding: 5px 8px 6px; }
  .rm b { display: block; font-size: 11px; letter-spacing: -.01em; }
  .rm .rd { font-size: 8.2px; margin: 2px 0 0; line-height: 1.4; }
  .rm .wy { font-size: 7.6px; color: ${TOKENS.MUTED}; margin: 0; padding: 5px 8px 6px;
            border-top: 1px solid ${TOKENS.BORDER}; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; font-size: ${landscape ? '8.6px' : '9.6px'}; }
  th { text-align: left; border-bottom: 1.5px solid ${TOKENS.BORDER}; padding: 3px 5px; font-size: 8.4px;
       text-transform: uppercase; letter-spacing: .04em; color: ${TOKENS.MUTED}; }
  td { border-bottom: 1px solid ${TOKENS.BORDER}; padding: 3px 5px; vertical-align: top; }
  .ok { color: ${SEV.ok}; font-weight: 700; }
  .bad { color: ${SEV.bad}; font-weight: 700; }
  .warn { color: ${SEV.warn}; font-weight: 700; }
  code { font-family: Consolas, monospace; font-size: .92em; }
  .new { display: inline-block; background: ${TOKENS.CHERRY_BG}; color: ${TOKENS.CHERRY_DEEP};
         font-size: 7px; letter-spacing: .06em; padding: 1px 4px; border-radius: 3px;
         vertical-align: 1px; margin-left: 4px; }
  .foot { margin-top: 7px; color: ${TOKENS.MUTED}; font-size: 8.4px;
          border-top: 1px solid ${TOKENS.BORDER}; padding-top: 5px; line-height: 1.5; }
</style></head><body><div class="pg">${body}</div></body></html>`;
}

/**
 * One composed cell: the room's surfaces, status tones and chart grid, the trade's accent family
 * and typefaces.
 *
 * The first version of this drew only the ground and the accent, and the screenshot showed why
 * that was not good enough: the two grounds are #EEF1F4 and #F4F4F7, so reading DOWN the matrix
 * nothing appeared to change and the header's claim was not what the picture proved. The cell now
 * draws the three things a room still owns after a trade has taken the visible groups, with their
 * hex values printed, because the room's half is the quiet half BY DESIGN and a picture that made
 * it look loud would be the wrong picture rather than a better one.
 */
function cell(spec) {
  const r = room(spec.room);
  const t = trade(spec.trade);
  const tones = r.tones.map(([lbl, bg, ink]) => `
    <span class="chip" style="background:${bg};color:${ink};border-color:${ink}22">${esc(lbl)}</span>`).join('');
  return `
  <div class="cell">
    <div class="bar" style="background:${t.rail}"><span>attention_model=${esc(r.kind)} &nbsp;register=${esc(t.kind)}</span></div>
    <div class="in" style="background:${r.ground}">
      <h3 style="color:${t.accent};font-family:${STACKS[t.display]}">${esc(t.label)} ${esc(r.label.toLowerCase())}</h3>
      <p class="cap" style="color:${r.ink};font-family:${STACKS[t.body]}">${esc(spec.caption)}</p>
      <div class="chart" style="background:${r.wash};border-color:${r.line}">
        <i class="g" style="border-color:${r.grid}"></i><i class="g" style="border-color:${r.grid}"></i>
        <i class="s" style="background:${t.accent};height:62%"></i>
        <i class="s" style="background:${t.accent}66;height:38%;left:34%"></i>
        <i class="s" style="background:${t.accent}66;height:50%;left:52%"></i>
        <i class="n" style="background:${r.now}"></i>
      </div>
      <p class="chips">${tones}</p>
      <p class="kv" style="color:${r.muted}">
        <b style="color:${t.accent}">trade</b> ${esc(t.accent)} accent, ${esc(t.type.toLowerCase())}<br>
        <b>room</b> ${esc(r.ground)} ground, ${esc(r.grid)} grid, ${esc(r.now)} now-line
      </p>
    </div>
  </div>`;
}

/** The one-page visual. Landscape, because the hero is a matrix and a matrix needs width. */
function buildVisual() {
  const cells = MATRIX.map(cell);
  const matrix = `
  <div class="mx">
    <div></div>
    <div class="axt">Trade: clinical</div>
    <div class="axt">Trade: logistics</div>
    <div class="axl">Room:<br>wallboard</div>
    ${cells[0]}${cells[1]}
    <div class="axl">Room:<br>ledger</div>
    ${cells[2]}${cells[3]}
  </div>`;

  const trades = TRADES.map((t) => `
    <div class="tr" style="border-top:3px solid ${t.accent}">
      <b style="color:${t.accent};font-family:${STACKS[t.display]}">${esc(t.label)}</b>
      <p class="tf" style="font-family:${STACKS[t.body]}">${esc(t.type)}</p>
      <p class="nt">${esc(t.note)}</p>
    </div>`).join('');

  const rooms = ROOMS.filter((r) => r.isNew).map((r) => `
    <div class="rm">
      <div class="t" style="background:${r.ground}">
        <b style="color:${r.ink}">${esc(r.label)}<span class="new">NEW IN D4</span></b>
        <p class="rd" style="color:${r.ink}">${esc(r.read)}</p>
      </div>
    </div>`).join('');

  const body = `
  <h1>Two axes, forty-eight rooms</h1>
  <p class="sub">D3 gave a proven attention claim a room. It did not stop a dental practice and a
  freight yard looking identical, because both are read from a wallboard. D4, 4 Dec 2026.</p>

  <div class="hdr"><b>The archetype says how the work is watched. It says nothing about what trade
  this is</b>, which is what a viewer reads first. Two axes now: <b>48 looks, up from 3</b>.
  <br>Read <b>ACROSS</b>: the trade changes the accent, both typefaces, the chart series.
  Read <b>DOWN</b>: the room changes the ground, the status tones, the grid, the now-line. Not
  equally loud, by design, so the hexes are printed.</div>

  ${matrix}

  <h2>The eight trades, and what each one may set</h2>
  <p style="margin:-1px 0 6px;color:${TOKENS.MUTED};font-size:8.8px">Seven tokens: both typefaces,
  the accent family, the chart series. Nothing else. Every label below is set in its own trade's
  display face and every note names the alternative it rejected.</p>
  <div class="trades">${trades}</div>

  <h2>The three rooms D3 left unhoused</h2>
  <p style="margin:-1px 0 6px;color:${TOKENS.MUTED};font-size:8.8px">The attention model has had six
  kinds since it shipped and only three had a room, so three proven claims were falling back to the
  engine default. None does now.</p>
  <div class="rooms">${rooms}</div>

  <div class="foot">
  <b>Measured, not asserted.</b> All 48 compositions pass WCAG AA on the ten pairs the stylesheet
  actually creates, computed rather than claimed. Distinctness is counted in token GROUPS, not
  tokens, because a palette nudged one shade scores well on a token count while reading as the same
  room. 3,256 tests pass across 186 suites. The mutation check ran 14 deliberate breaks and caught
  12 on the first pass; both survivors were missing guards rather than wrong code, and 14 of 14 are
  caught now. &nbsp;PR ${esc(PR)}
  </div>`;
  return shell('D4: two axes, forty-eight rooms', body, true);
}

/** The verification document. Portrait, prose, and it states the gaps as plainly as the wins. */
function buildDocument() {
  const partition = PARTITION.map(([g, toks, owner, cls]) => `
    <tr>
      <td><code>${esc(g)}</code></td>
      <td><code>${esc(toks)}</code></td>
      <td class="${cls === 'shared' ? 'warn' : ''}">${esc(owner)}</td>
    </tr>`).join('');

  const mutations = MUTATIONS.map(([what, verdict, note]) => `
    <tr>
      <td>${esc(what)}${note ? `<br><span style="color:${TOKENS.MUTED};font-size:.92em">${esc(note)}</span>` : ''}</td>
      <td class="${verdict === 'caught' ? 'ok' : 'bad'}">${verdict === 'caught' ? 'Caught' : 'SURVIVED, fixed'}</td>
    </tr>`).join('');

  const body = `
  <h1>D4 verification record</h1>
  <p class="sub">The register axis, plus the three attention models D3 left unhoused.
  Todo 10577056151, demo-design list. 4 December 2026. Session CC-20261204-d3m1.</p>

  <div class="hdr"><b>What this rung answers.</b> D3 fixed "every demo is watched the same way." It
  did not fix the complaint underneath: a dental practice and a freight yard are BOTH read from a
  wallboard, so under D3 alone the two demos still came out identical. The archetype decides how the
  work is watched. The trade is a second, independent axis, and it is the one a viewer reads first.</div>

  <h2>What shipped</h2>
  <p>Eight registers (clinical, civic, industrial, financial, legal, logistics, hospitality, field)
  in a new <code>demoShape/designRegisters.ts</code>, each owning seven tokens. LEDGER, COMPANION
  and SENTINEL added to <code>designArchetypes.ts</code>, so all six attention models now have a
  room. <code>app.register</code> declared in the contract, a
  <code>ConnectedDemoRegisterRefused</code> guard at the persist boundary, and the trade layered
  over the earned room in <code>demoRender.ts</code>. <code>designContrast.ts</code> was extracted
  first, because <code>designArchetypes.ts</code> stood at 415 lines and the Modular Composition
  Rule says the next change splits before it adds.</p>

  <h2>The three rooms D3 left unhoused</h2>
  <p>The attention model has had six kinds since it shipped and only three had a room, so three
  proven claims were falling back to the engine default. None does now. Each rationale names the
  alternative it rejected, because a reason that rejects nothing is a label.</p>
  <table>
    <tr><th style="width:15%">Room</th><th>Read as</th><th>Why this palette, and what it rejected</th></tr>
    ${ROOMS.filter((r) => r.isNew).map((r) => `
    <tr>
      <td><code>${esc(r.kind)}</code></td>
      <td>${esc(r.read)}</td>
      <td>${esc(r.why)}</td>
    </tr>`).join('')}
  </table>

  <h2>The token partition, and a claim of mine that was wrong</h2>
  <p>I wrote, in the module docblock and in the runbook reference, that two rooms under one trade
  differ in "the other three" token groups. That was wrong. They differ in FOUR, and the partition
  has three states rather than two, because two groups are split down the middle on purpose.</p>
  <table>
    <tr><th>Group</th><th>Tokens</th><th>Owner</th></tr>
    ${partition}
  </table>
  <p style="margin-top:7px"><code>chart</code> is split because the series is the trade's own
  subject while the grid, the now-line and the chart text say how closely this room is read.
  <code>brand</code> is split because <code>demo</code> stays with the room: the "simulated" badge
  is the PLATFORM's mark, and a demo that rebrands its own disclaimer per trade is doing the one
  piece of branding it must never do. The test reads four rather than three because bending it to
  the tidier sentence would be the sentence checking itself.</p>

  <h2>One thing D8 should know before it is built</h2>
  <p>Building the visual surfaced something the code is right about and a gate could still get
  wrong. The two axes are deliberately not equally loud: the register takes the three groups a
  reader registers first, so once a trade is layered on, two ROOMS differ only in the quieter
  half, the ground, the status tones, the chart grid and the now-line. The first draft of the
  matrix drew only the ground and the accent, and the screenshot showed four cells that looked
  identical down each column, because the two grounds are <code>#EEF1F4</code> and
  <code>#F4F4F7</code>.</p>
  <p>That is honest behavior, not a defect. But it means <b>a distinctness gate that counts token
  GROUPS will score a clinical wallboard and a clinical ledger as four groups apart, which is true,
  while a person may still read them as the same room.</b> D8 should decide deliberately whether
  four quiet groups clear its bar, rather than inheriting a count that happens to pass. Recorded
  here because it was found by looking at the rendered page, which is the only place it was
  visible.</p>

  <h2>Earned, never guessed</h2>
  <p>A register is verified against the spec's own content: two distinct markers across two
  distinct evidence sources, or the boundary refuses the spec and says what it DID find. One word
  in one place is a coincidence, and a repeated noun would clear any plain count. The claim's own
  <code>why</code> and <code>evidence</code> prose is never read to decide anything, which is the
  whole point. Precedence is three deep: a stated design beats everything and drops the earned room
  and the register whole, a stated accent survives its room so a brand mark is never overruled, and
  the register layers only on top of an earned room, never over the engine default.</p>

  <h2>The evidence source that does not exist</h2>
  <p>The ticket named four evidence sources. Three are declared fields. <b>"The systems it plugs
  into" is not in the contract</b>, so the module reads <code>evidence_refs</code> and
  <code>side_effects</code>, where a system name actually lands today, and says so in its docblock
  rather than silently reading a field the parse already throws away. That defect class has now
  cost this pipeline four times: <code>kit_version</code>, <code>source</code>, the agent roster,
  and <code>app.accent</code>. D9 closes it.</p>

  <h2>Mutation check: 14 breaks, 12 caught first pass, 14 of 14 now</h2>
  <table>
    <tr><th style="width:76%">Deliberate break</th><th>Verdict</th></tr>
    ${mutations}
  </table>
  <p style="margin-top:7px">Both survivors were missing guards rather than wrong code, which is the
  useful kind of finding: the behavior was right and nothing was holding it. One of the new
  assertions was itself wrong on first run, checking that a wallboard's RAIL survived under a
  clinical trade, when the rail is one of the seven tokens a register owns. Re-aimed at the ground,
  which no register may touch, with the reason left in the test.</p>

  <h2>Two tests whose premises this change makes false</h2>
  <p><code>demoRenderDesign</code> asserted that an attention model pulls in no design, and
  <code>designArchetypes</code> used <code>ledger</code> as the example of a claim with no room.
  Both were true when written and are deliberately false now. Neither was deleted: each is narrowed
  or re-aimed at what remains true, with the reason written in, and the fallback behavior moved to
  where it can still be exercised, since an unknown kind cannot reach the renderer at all.</p>

  <h2>Verification</h2>
  <table>
    <tr><th>Gate</th><th>Result</th></tr>
    <tr><td><code>backend/src/services/sbp</code></td><td class="ok">3,256 passed, 186 suites</td></tr>
    <tr><td><code>designRegisters.test.ts</code></td><td class="ok">27 tests, all pass</td></tr>
    <tr><td><code>demoRenderDesign.test.ts</code></td><td class="ok">3 added, all pass</td></tr>
    <tr><td>All 48 compositions, WCAG AA on 10 pairs</td><td class="ok">computed, no failure</td></tr>
    <tr><td><code>americanSpelling</code>, <code>bannedWordOutboundCopy</code>, <code>skillRunbookCoverage</code></td><td class="ok">green</td></tr>
    <tr><td>Backend <code>tsc --noEmit</code></td><td class="ok">no error in any file this branch touches</td></tr>
    <tr><td>Mutation check</td><td class="ok">14 of 14 caught</td></tr>
    <tr><td>CI on the PR</td><td class="ok">11 checks pass, base current with main</td></tr>
  </table>
  <p style="margin-top:6px;color:${TOKENS.MUTED};font-size:9.6px">The nine errors
  <code>tsc</code> does report are this worktree's absent <code>maxmind</code> and
  <code>@anthropic-ai/sdk</code>, in files this branch does not touch. Both are declared in
  <code>package.json</code> and resolve in CI, where the backend typecheck passes.</p>

  <div class="foot"><b>Ladder position.</b> D1 attention claim, D2 design layer, D3 three rooms,
  <b>D4 the other three rooms plus eight trades</b>, D5 tempo and stakes, D6 justification gate,
  D7 story cover, D8 distinctness gate, D9 close the closed-schema stripping defect class.
  <br>PR ${esc(PR)}</div>`;
  return shell('D4 verification record', body, false);
}

module.exports = { buildVisual, buildDocument, ROOMS, TRADES, MATRIX, PARTITION, MUTATIONS };
