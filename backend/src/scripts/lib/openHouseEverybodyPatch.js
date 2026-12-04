/**
 * openHouseEverybodyPatch: make the Open House "EVERYBODY wins" offer impossible to skip by accident.
 *
 * What went wrong (Dec 3 2026 Open House): the 50%-off-the-year offer only switched on if the presenter pressed Draw a
 * SECOND time on the "Surprises #2 and #3" slide. Nothing on screen asked for that press, and the very next slide
 * ("EVERYBODY wins ... It's already on your account") looks identical whether the offer is on or not. The second press
 * never happened, kit_config_json.flashDiscount stayed empty, and the online checkout would have charged full price.
 *
 * This patch rewrites the deck's own script (the deck lives in live_sessions.kit_config_json.customDeck.html, not in
 * this repo) so that:
 *   1. ONE function, activateFlash(), calls POST .../flash-discount. The server call is idempotent (activateFlashDiscount
 *      keeps the first activation time), so calling it more than once is safe.
 *   2. Showing the "EVERYBODY wins" slide (data-oh="everybody") in live Present switches the offer on by itself, and the
 *      slide shows a large status line: green "50% is ON for N people", or red "NOT on yet: press F to try again".
 *   3. After the real Surprise #2 winner lands, the draws slide says "Press Draw again for Surprise #3".
 *   4. The Draw-again path (drawEverybody) uses the same activateFlash(), so the two can never disagree.
 *
 * Failure modes handled: server refuses (shows its error, red, F retries), no connection (red, F retries), rehearsal
 * mode (says so, never calls the server), a deck that is already patched (returned unchanged), a deck whose code no
 * longer matches the anchors (throws AnchorMissing naming the anchor; nothing half-patched is returned).
 * Not handled: a deck with no EVERYBODY draw at all (throws), and the PaySimple side of checkout.
 *
 * Usage: node openHouseEverybodyPatch.js <in.html> <out.html>
 */
'use strict';

const MARKER = '/* oh-everybody-patch v1 */';

class AnchorMissing extends Error {
  constructor(name) { super(`deck code changed: anchor "${name}" not found exactly once`); this.name = 'AnchorMissing'; }
}

const FLASH_FUNCS = `
  ${MARKER}
  // One way to switch the 50% offer on. Idempotent on the server, so the draw and the EVERYBODY slide can both call it.
  var flashState = 'idle', flashInfo = null, flashError = '';
  function flashText(){
    if (!LIVE) return 'Rehearsal: the offer switches on only in live Present.';
    if (flashState === 'on') return '✅ 50% off the year is ON in the app for ' + flashInfo.qualifying + ' people signed in · ends 11:59 PM CT';
    if (flashState === 'failed') return '⚠️ The 50% offer is NOT on yet (' + flashError + '). Press F to try again.';
    return 'Switching the 50% offer on…';
  }
  function paintFlash(){
    document.querySelectorAll('[data-flashstatus]').forEach(function(el){
      el.textContent = flashText();
      el.style.color = flashState === 'on' ? '#7CF29A' : flashState === 'failed' ? '#FF6B6B' : '#F5C542';
    });
    var right = document.querySelector('.slide[data-everybody] .pright');
    if (right && right.style.display === 'block') right.textContent = flashText();
  }
  function activateFlash(){
    if (!LIVE || !apiUrl('flash-discount') || flashState === 'on' || flashState === 'pending') { paintFlash(); return; }
    flashState = 'pending'; paintFlash();
    fetch(apiUrl('flash-discount') + '?t=' + encodeURIComponent(K.token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deadline: DEADLINE_ISO }) })
      .then(function(r){ return r.json().then(function(d){ if (r.ok) { flashState = 'on'; flashInfo = d; } else { flashState = 'failed'; flashError = (d && d.error) || 'the server said no'; } }); })
      .catch(function(){ flashState = 'failed'; flashError = 'no connection'; })
      .then(paintFlash);
  }
  // Showing the EVERYBODY slide is enough: no second Draw press needed.
  function everybodySlide(){
    var s = slides[i];
    if (!s || s.dataset.oh !== 'everybody') return;
    var box = s.querySelector('[data-flashstatus]');
    if (!box) {
      box = document.createElement('div'); box.setAttribute('data-flashstatus', '1'); box.setAttribute('role', 'status');
      box.style.cssText = 'margin-top:2.5vh;font-size:clamp(18px,2vw,30px);font-weight:800';
      (s.querySelector('.center') || s).appendChild(box);
    }
    var draw = slides.find(function(x){ return x.dataset.everybody; });
    if (draw && LIVE) markEverybody(draw);
    activateFlash();
  }
`;

const EDITS = [
  {
    name: 'flash functions',
    from: '  function bigConfetti(){ confetti(); setTimeout(confetti, 700); setTimeout(confetti, 1500); }',
    to: (a) => a + '\n' + FLASH_FUNCS,
  },
  {
    name: 'draw-again fetch',
    from: "    var activated = null, failed = null;\n    if (LIVE && apiUrl('flash-discount')) {\n      fetch(apiUrl('flash-discount') + '?t=' + encodeURIComponent(K.token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deadline: DEADLINE_ISO }) })\n        .then(function(r){ return r.json().then(function(d){ if (r.ok) activated = d; else failed = (d && d.error) || 'Offer not switched on'; }); })\n        .catch(function(){ failed = 'No connection: press Draw again to switch the offer on'; });\n    }\n",
    to: () => '    activateFlash();\n',
  },
  {
    name: 'draw-again status text',
    from: "          right.textContent = !LIVE ? 'Rehearsal: the offer switches on only in live Present.'\n            : failed ? '⚠️ ' + failed\n            : activated ? '✅ 50% off the year is ON in the app for ' + activated.qualifying + ' people signed in · ends 11:59 PM CT'\n            : '✅ Switching the offer on…';",
    to: () => '          right.textContent = flashText();',
  },
  {
    name: 'slide change',
    from: "broadcast(); render(); poll(); if (typeof tick === 'function' && flashbar) tick();",
    to: (a) => a + " if (typeof everybodySlide === 'function') everybodySlide();",
  },
  {
    name: 'F retries',
    from: "    else if (e.key === 'Home') show(0);",
    to: (a) => "    else if ((e.key === 'f' || e.key === 'F') && slides[i].dataset.oh === 'everybody') { if (flashState === 'failed') flashState = 'idle'; everybodySlide(); }\n" + a,
  },
  {
    name: 'draw-again hint',
    from: '      renderWinners(s); confetti();\n    }, 85);',
    to: () => "      renderWinners(s); confetti();\n      if (s.dataset.everybody && result.draw_number === max - 1) { var hint = s.querySelector('.pright'); if (hint) { hint.style.display = 'block'; hint.textContent = '🎁 Press Draw again for Surprise #3'; } }\n    }, 85);",
  },
];

/** Patch one deck. Pure: returns new HTML, or the same HTML if it is already patched. Throws AnchorMissing. */
function patchDeck(html) {
  if (typeof html !== 'string') throw new TypeError('deck html must be a string');
  if (html.includes(MARKER)) return html;
  let out = html;
  for (const e of EDITS) {
    if (out.split(e.from).length !== 2) throw new AnchorMissing(e.name);
    out = out.replace(e.from, () => e.to(e.from));
  }
  return out;
}

module.exports = { patchDeck, AnchorMissing, MARKER };

if (require.main === module) {
  const fs = require('fs');
  const [, , inFile, outFile] = process.argv;
  if (!inFile || !outFile) { console.error('usage: node openHouseEverybodyPatch.js <in.html> <out.html>'); process.exit(2); }
  const before = fs.readFileSync(inFile, 'utf8');
  const after = patchDeck(before);
  fs.writeFileSync(outFile, after);
  console.log(JSON.stringify({ event: 'oh_everybody_patch', outcome: 'success', already: before === after, bytes: after.length }));
}
