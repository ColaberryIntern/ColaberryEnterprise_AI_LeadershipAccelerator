/**
 * The Open House EVERYBODY offer must switch on from the EVERYBODY slide itself, not only from a second Draw press
 * (Dec 3 2026: the press was skipped and the offer never went on).
 */
const { patchDeck, AnchorMissing, MARKER } = require('../openHouseEverybodyPatch');

// The six pieces of deck code the patch anchors on, exactly as they appear in the Nov 19 / Dec 3 decks.
const DECK = [
  '<script>(function(){',
  '  function draw(s){',
  '    var key = s.dataset.poll, max = Number(s.dataset.raffle) || 1;',
  '    var t = setInterval(function(){',
  '      renderWinners(s); confetti();\n    }, 85);',
  '  }',
  '  function bigConfetti(){ confetti(); setTimeout(confetti, 700); setTimeout(confetti, 1500); }',
  '  function drawEverybody(s){',
  "    var activated = null, failed = null;\n    if (LIVE && apiUrl('flash-discount')) {\n      fetch(apiUrl('flash-discount') + '?t=' + encodeURIComponent(K.token), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deadline: DEADLINE_ISO }) })\n        .then(function(r){ return r.json().then(function(d){ if (r.ok) activated = d; else failed = (d && d.error) || 'Offer not switched on'; }); })\n        .catch(function(){ failed = 'No connection: press Draw again to switch the offer on'; });\n    }\n",
  "          right.textContent = !LIVE ? 'Rehearsal: the offer switches on only in live Present.'\n            : failed ? '⚠️ ' + failed\n            : activated ? '✅ 50% off the year is ON in the app for ' + activated.qualifying + ' people signed in · ends 11:59 PM CT'\n            : '✅ Switching the offer on…';",
  '  }',
  "  function show(n){ broadcast(); render(); poll(); if (typeof tick === 'function' && flashbar) tick(); }",
  "  addEventListener('keydown', function(e){",
  "    if (e.key === 'n') {}\n    else if (e.key === 'Home') show(0);",
  '  });',
  '})();</script>',
].join('\n');

describe('openHouseEverybodyPatch', () => {
  const out = patchDeck(DECK);

  it('happy path: the EVERYBODY slide switches the offer on when it is shown', () => {
    expect(out).toContain(MARKER);
    expect(out).toContain("if (typeof everybodySlide === 'function') everybodySlide();");
    expect(out).toContain("s.dataset.oh !== 'everybody'");
  });

  it('there is exactly one call site for the flash-discount endpoint, and the draw uses it', () => {
    expect(out.split("apiUrl('flash-discount') + '?t='").length - 1).toBe(1);
    expect(out).toMatch(/function drawEverybody\(s\)\{\n {4}activateFlash\(\);/);
    expect(out).not.toContain('var activated = null, failed = null;');
  });

  it('the draws slide tells the presenter to press Draw again after Surprise #2', () => {
    expect(out).toContain('Press Draw again for Surprise #3');
    expect(out).toContain('result.draw_number === max - 1');
  });

  it('failure path: a refusal or no connection is shown in red with F to retry', () => {
    expect(out).toContain('NOT on yet');
    expect(out).toContain("flashError = 'no connection'");
    expect(out).toContain("(e.key === 'f' || e.key === 'F') && slides[i].dataset.oh === 'everybody'");
  });

  it('rehearsal never calls the server', () => {
    expect(out).toMatch(/if \(!LIVE \|\| !apiUrl\('flash-discount'\) \|\| flashState === 'on' \|\| flashState === 'pending'\) \{ paintFlash\(\); return; \}/);
  });

  it('idempotent: patching a patched deck returns it unchanged', () => {
    expect(patchDeck(out)).toBe(out);
  });

  it('boundary: a deck whose code changed is refused, never half-patched', () => {
    expect(() => patchDeck(DECK.replace('function bigConfetti(){', 'function bigConfetti2(){'))).toThrow(AnchorMissing);
    expect(() => patchDeck(DECK + DECK)).toThrow(/not found exactly once/);
    expect(() => patchDeck('')).toThrow(AnchorMissing);
    expect(() => patchDeck(null)).toThrow(TypeError);
  });

  it('the patched script still parses', () => {
    const js = out.replace(/^<script>/, '').replace(/<\/script>$/, '');
    expect(() => new Function(js)).not.toThrow();
  });
});
