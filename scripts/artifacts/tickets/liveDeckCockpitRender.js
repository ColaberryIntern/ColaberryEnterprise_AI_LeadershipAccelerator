/**
 * Artifacts for the Weekly Live deck ticket: the presenter cockpit, the check-in copy
 * control, and the guard that stops Studio overwriting a deck edited by hand.
 *
 * Two outputs, deliberately different jobs:
 *
 *   buildVisual()   ONE landscape page. A producer who opens only this should be able to
 *                   say what broke, what now exists, and what to press.
 *   buildDocument() The record: why the work exists, what changed, what was actually
 *                   verified and by which gate, what is NOT covered, and the rollback.
 *
 * ASCII only, no emoji, no em dashes: this route has mangled UTF-8 before, and the same
 * text is quoted into Basecamp comments.
 */
const { TOKENS, esc, baseCss } = require('../artifactTheme');

const T = TOKENS;

const page = (title, body, extraCss) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${baseCss()}${extraCss || ''}</style></head><body>${body}</body></html>`;

/* ------------------------------------------------------------------ the one page */

const VISUAL_CSS = `
  body { font-size: 9.5px; }
  .wrap { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
  .full { grid-column: 1 / -1; }
  h1 { font-size: 17px; margin: 0 0 1px; color: ${T.INK}; }
  .sub { color: ${T.MUTED}; margin: 0 0 7px; font-size: 10px; }
  .card { border: 1px solid ${T.BORDER}; border-radius: 6px; padding: 6px 9px; }
  .card h3 { margin: 0 0 5px; font-size: 11.5px; letter-spacing: .02em;
             text-transform: uppercase; color: ${T.MUTED}; }
  .bad { border-left: 3px solid ${T.SEV.bad}; }
  .ok  { border-left: 3px solid ${T.SEV.ok}; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 5px; vertical-align: top; text-align: left; }
  th { color: ${T.MUTED}; font-weight: 600; border-bottom: 1px solid ${T.BORDER}; }
  tr + tr td { border-top: 1px solid ${T.BG_ALT}; }
  .mono { font-family: Consolas, monospace; font-size: 9.5px; }
  .dark { background: ${T.INK}; color: #fff; border-radius: 6px; padding: 7px 10px; }
  .dark h3 { color: #cbd5e0; }
  .dark .mono { color: #ffd7d9; }
  .cock { display: grid; grid-template-columns: 1fr 1fr 1fr 2fr; gap: 3px; }
  .pane { border: 1px solid ${T.BORDER}; border-radius: 4px; padding: 5px 4px;
          text-align: center; background: ${T.BG_ALT}; }
  .pane b { display: block; font-size: 9.5px; }
  .pane span { color: ${T.MUTED}; font-size: 8.5px; }
  .pane.sel { background: ${T.CHERRY_BG}; border-color: ${T.CHERRY}; }
  .step { margin: 0; padding-left: 15px; }
  .step li { margin-bottom: 2px; }
`;

function buildVisual() {
  const changes = [
    ['The presenter cockpit', 'Class chat, attendee view and the Studio live room beside the notes',
     'Press P. Four columns, Live tab already selected'],
    ['Check-in link, one click', 'A button on the lobby slide copies the link for the Zoom chat',
     'If the browser blocks the clipboard it now says so'],
    ['Save refuses a hand edit', 'Studio fingerprints the deck it writes and will not overwrite a change it did not make',
     'Rebuild from the plan still replaces it deliberately'],
    ['The vote opens and closes the class', 'The writer must ask the same question early and again near the end',
     'Enforced by the validator, not by the prompt alone'],
    ['The emitted script must parse', 'A gate runs the deck\'s own JavaScript through the parser',
     'A missing quote used to pass every other check'],
  ];
  const rows = changes.map(([a, b, c]) => `<tr><td><b>${esc(a)}</b></td><td>${esc(b)}</td><td style="color:${T.MUTED}">${esc(c)}</td></tr>`).join('');

  return page('Weekly Live deck: cockpit, copy control, write guard', `
  <h1>A deck save was deleting the presenter cockpit</h1>
  <p class="sub">Weekly Live Studio. Shipped 8 December 2026. Pull request 4792.</p>
  <div class="wrap">

    <div class="card bad">
      <h3>What was wrong</h3>
      <p style="margin:0 0 4px">On 30 November the cockpit and the check-in control were typed
      straight into the deck HTML <b>stored in one session's database row</b>. Neither existed in
      the renderer.</p>
      <p style="margin:0">So every save was destructive. Save re-renders from the stored plan, and
      the plan has never known about either. On 7 December, two hours before class, a plan edit
      plus a save removed the presenter view. It came back from a backup.</p>
    </div>

    <div class="card ok">
      <h3>What is true now</h3>
      <p style="margin:0 0 4px">Both controls are <b>in the renderer</b>, so a save rebuilds them
      instead of removing them.</p>
      <p style="margin:0">And Studio now records a fingerprint of the deck it wrote. If the stored
      deck no longer matches, the next save <b>stops and explains itself</b> rather than
      overwriting work it cannot see.</p>
    </div>

    <div class="card full">
      <h3>What the presenter window looks like after pressing P</h3>
      <div class="cock">
        <div class="pane"><b>Speaker notes</b><span>timer, next slide</span></div>
        <div class="pane"><b>Class chat</b><span>reloads itself</span></div>
        <div class="pane"><b>What attendees see</b><span>the real page</span></div>
        <div class="pane sel"><b>Live room</b><span>Studio, tab pre-selected</span></div>
      </div>
    </div>

    <div class="card full">
      <h3>The five changes</h3>
      <table><tr><th style="width:21%">Change</th><th style="width:44%">What it does</th><th>What you will notice</th></tr>${rows}</table>
    </div>

    <div class="dark full">
      <h3>The part worth your two minutes</h3>
      <p style="margin:0 0 3px">Porting the cockpit dropped <b>one character</b>, the closing quote
      of a stylesheet string. That left the deck's whole script unterminated, so the browser threw
      all of it away: no navigation, no check-in link, no QR code, no polls, no presenter window.
      Strictly worse than the bug being fixed.</p>
      <p style="margin:0 0 3px">It passed the type check, the test suite, and a byte-for-byte
      comparison against the reference copy, which held because both files were missing the same
      character and so agreed on being wrong.</p>
      <p style="margin:0"><b>The fix that matters is the gate, not the quote.</b> A test now runs
      the deck's JavaScript through the parser, so a renderer that emits dead code fails before it
      reaches a classroom.</p>
    </div>

    <div class="card">
      <h3>How far it got</h3>
      <p style="margin:0">Built, tested, eleven of twelve checks green and one skipped, merged
      8 December, deployed with the image pinned by digest, then verified against the real stored
      deck without writing to it.</p>
    </div>

    <div class="card">
      <h3>Still yours to decide</h3>
      <p style="margin:0">The 7 December deck carries the slide you rewrote while its plan holds
      the original, and the class aired. Last week's replay is still held. The Weekly Live room
      still points at the closed November cohort.</p>
    </div>

  </div>`, VISUAL_CSS);
}

/* ------------------------------------------------------------------ the record */

const DOC_CSS = `
  h1 { font-size: 21px; margin: 0 0 3px; }
  h2 { font-size: 14px; margin: 20px 0 6px; padding-bottom: 3px;
       border-bottom: 2px solid ${T.CHERRY}; color: ${T.INK}; }
  h3 { font-size: 12px; margin: 13px 0 3px; color: ${T.CHERRY_DEEP}; }
  .sub { color: ${T.MUTED}; margin: 0 0 4px; }
  p, li { font-size: 11px; line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; margin: 7px 0; font-size: 10.5px; }
  th, td { border: 1px solid ${T.BORDER}; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: ${T.BG_ALT}; color: ${T.MUTED}; }
  code { font-family: Consolas, monospace; font-size: 10px; background: ${T.BG_ALT};
         padding: 0 3px; border-radius: 3px; }
  .note { background: ${T.CHERRY_BG}; border-left: 3px solid ${T.CHERRY};
          padding: 7px 10px; margin: 8px 0; }
`;

function buildDocument() {
  const verif = [
    ['Does the deck script still parse', 'A test runs the emitted body through the JavaScript parser',
     'Added by this work. It is the gate the one-character defect got past'],
    ['Is the cockpit in the renderer', 'Assertions on the rendered deck for the grid and all three panes',
     'Plus a byte-for-byte pin against the hand-built reference copy'],
    ['Does the copy control work', 'The lobby slide is asserted to contain no hex color at all',
     'Production hardcoded a red; the button resolves the token instead'],
    ['Does the guard refuse a hand edit', 'Eight pure-function tests, eight service tests with the database mocked',
     'And two tests against real Postgres in the integration tier'],
    ['Does the fingerprint survive a save', 'A round trip through the kit-config merge, and a real JSONB write',
     'An audit found the merge would have stripped it and silently disarmed the guard'],
    ['Is the governance vote enforced', 'The validator rejects a plan without a matching opening and closing vote',
     'Enforced in code, so the writer cannot talk its way out of it'],
  ];
  const vrows = verif.map(([a, b, c]) => `<tr><td><b>${esc(a)}</b></td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('');

  return page('Weekly Live deck: the record', `
  <h1>Weekly Live deck: the presenter cockpit, the check-in link, and a save that stops</h1>
  <p class="sub">Shipped 8 December 2026. Pull request 4792, nine commits, seventeen files.</p>

  <h2>Why this work exists</h2>
  <p>On 30 November a presenter cockpit, a four column layout putting the class chat, the attendee
  view and the Studio live room beside the speaker notes, plus a click to copy check-in control,
  were added by hand to the deck HTML stored in one session's database row. Neither existed
  anywhere in the renderer.</p>
  <p>That made every deck save destructive. Save re-renders from the stored plan, so it could only
  ever produce a deck without them. On 7 December, two hours before a live class, a plan edit plus
  a save did exactly that and removed the presenter view. It was restored from a byte-identical
  backup.</p>
  <div class="note"><b>The deck was the visible loss. The real defect is that the renderer and
  production had diverged, and nothing in the system could tell.</b></div>

  <h2>What changed</h2>
  <h3>1. The cockpit is part of the renderer</h3>
  <p>The presenter stylesheet, the pane builder, the pane wiring, the full width window geometry
  and a reload control were ported out of the live deck by a fail-closed script rather than
  retyped. The reference copy the test suite pins against moved with it, because the two have to
  agree or the pin is meaningless.</p>
  <p>The production deck predates the class survey, so a plain copy and paste would have quietly
  removed survey support from the presenter window. There is now a test asserting it survives.</p>

  <h3>2. The check-in link is one click from the Zoom chat</h3>
  <p>The lobby slide carries a copy control on the link itself and on a button. The copy helper was
  also hardened: the version in production reported success even when the browser refused the
  clipboard. It now falls back, and if that fails too it says so.</p>

  <h3>3. A save will not overwrite a hand edit</h3>
  <p>Studio records a hash of the deck it writes. Before the next save it compares. A deck that no
  longer matches is refused with a message naming the choice: move the change into the renderer, or
  rebuild from the plan deliberately. Rebuild passes a force flag and still replaces the deck.</p>
  <p>A deck written before hashes existed has none, so refusing all of them would block the first
  save on every session. For that one generation of decks the cockpit markup stands in for the
  hash, which closes the known case and then retires itself.</p>

  <h3>4. The class opens and closes on the same question</h3>
  <p>The validator now requires one vote in the opening slides and another near the end, with the
  same options in the same order and a different key, so the room sees its own answer move. This is
  enforced in code rather than requested in a prompt.</p>

  <h3>5. The emitted JavaScript has to parse</h3>
  <p>A renderer that emits code as text can emit broken code and pass every other gate. A test now
  runs the deck's own script body through the parser, and a second checks that the presenter
  stylesheet closes every string it opens.</p>

  <h2>What was verified, and by what</h2>
  <table><tr><th style="width:24%">Question</th><th style="width:38%">How it is answered</th><th>Note</th></tr>${vrows}</table>
  <p>Twelve checks ran on the pull request: eleven passed, one skipped, none failed. One frontend
  failure appeared and was confirmed a flake by re-run, in a file this branch does not contain.
  Nine mutation checks were run against the new tests, each one re-introducing a specific defect;
  all nine were caught.</p>

  <h2>What is not covered</h2>
  <ul>
    <li><b>No browser automation of the presenter window.</b> The cockpit is asserted as rendered
    markup, not as a window that opened. Pressing P is a manual check.</li>
    <li><b>The chat pane and its reload backstop were ported as they were.</b> They were working in
    the live deck and were deliberately not redesigned in the same change.</li>
    <li><b>The guard protects the next hand edit, not every past one.</b> A legacy deck edited in a
    way that involves no cockpit markup would pass once, and be fingerprinted from then on.</li>
    <li><b>The save and rebuild round trip was exercised against real Postgres in the integration
    tier, not against a live class session.</b> The only plan in production that carries a blueprint
    is the session that aired on 7 December, and nothing was written to it.</li>
  </ul>

  <h2>Rollback</h2>
  <table>
    <tr><th style="width:18%">If</th><th>Then</th></tr>
    <tr><td>The deck renders wrongly</td><td>Redeploy the previous image by digest. The deck is
    re-rendered on save, so the old renderer produces the old deck.</td></tr>
    <tr><td>The guard blocks a save you wanted</td><td>Use Rebuild from the plan. It carries the
    force flag and replaces the deck.</td></tr>
    <tr><td>The guard has to come out entirely</td><td>It is one call in one function. Removing it
    restores the previous behavior, including the behavior that caused this.</td></tr>
  </table>

  <h2>Three decisions that are not build work</h2>
  <ol>
    <li><b>The 7 December session.</b> Its stored deck carries the slide that was rewritten by hand
    on the day, while its plan still holds the original. The class aired, so re-rendering would
    replace what went out. Nothing has touched that row.</li>
    <li><b>Last week's held replay.</b> Two occurrences are still unbound, with 49 minutes of
    post-broadcast footage.</li>
    <li><b>The Weekly Live room still points at the closed November cohort.</b></li>
  </ol>`, DOC_CSS);
}

module.exports = { buildVisual, buildDocument };
