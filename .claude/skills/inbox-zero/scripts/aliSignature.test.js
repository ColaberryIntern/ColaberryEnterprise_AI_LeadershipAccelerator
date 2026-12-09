// The signature half of sendAsAli. Run: node --test .claude/skills/inbox-zero/scripts/
//
// WHY THIS EXISTS. sendAsAli.test.js proves the BODY cannot go out wrong. Nothing proved the same
// about the signature, and the signature is where the quiet failures live: on 2026-09-15 five emails
// went out text-only, so recipients saw the plain-text fallback instead of Ali's real block, and he
// had to point it out. On 2026-12-05 the prod host was still signing him with a title retired three
// weeks earlier. Neither was caught by anything.
//
// The asset is not free-form HTML. sendAsAli.js reads it at runtime and depends on four things that
// are invisible until a send fails or, worse, succeeds and looks wrong:
//   1. it must carry a cid: reference, or the logo attachment is built with cid undefined;
//   2. "Managing Director" must appear exactly once, or the send aborts on the count check;
//   3. it must be a FRAGMENT, because the sender nests it inside its own <div>;
//   4. a data: URI cannot be used, however well it previews, because Outlook strips it.
// Each of those is asserted below against the real file on disk.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ASSETS = path.join(__dirname, '..', 'assets');
const SIG = fs.readFileSync(path.join(ASSETS, 'ali_signature.html'), 'utf8');
const { PLAIN_SIG } = require('./sendAsAli');

/** The decided title. Renamed 2026-11-17 with the program; "AI" is not optional. */
const TITLE = 'Managing Director | Forward Deployed AI Engineer';
const count = (s, re) => (s.match(re) || []).length;

test('the HTML and the plain text carry the same, current title', () => {
  assert.ok(SIG.includes(TITLE), 'ali_signature.html is not using the decided title');
  assert.ok(PLAIN_SIG.includes(TITLE), 'the plain-text fallback is not using the decided title');
  // The old names must not survive anywhere: a reader seeing either knows the signature is stale.
  for (const stale of [/AI Systems Architect/i, /Forward Deployed Engineer\b(?! )/]) {
    assert.doesNotMatch(SIG, stale);
    assert.doesNotMatch(PLAIN_SIG, stale);
  }
});

test('"Managing Director" appears exactly once in each, which the send checks before it goes', () => {
  assert.strictEqual(count(SIG, /Managing Director/g), 1);
  assert.strictEqual(count(PLAIN_SIG, /Managing Director/g), 1);
});

test('he is named exactly once, so no email can read as double signed', () => {
  assert.strictEqual(count(SIG, /Ali Muwwakkil/g), 1);
  assert.strictEqual(count(PLAIN_SIG, /Ali Muwwakkil/g), 1);
});

test('the logo is an inline cid attachment, never a data: URI', () => {
  const cid = (SIG.match(/cid:([^"']+)/) || [])[1];
  assert.ok(cid, 'no cid: in the signature, so sendAsAli would attach the logo with cid undefined');
  assert.strictEqual(count(SIG, /cid:/g), 1);
  // Outlook desktop drops data: images. It previews perfectly in a browser and then ships broken.
  assert.doesNotMatch(SIG, /data:image/);
  assert.ok(fs.existsSync(path.join(ASSETS, 'ali_signature_logo.png')), 'the cid points at a file that is not here');
});

test('the logo file is big enough not to look soft on a high-DPI screen', () => {
  const png = fs.readFileSync(path.join(ASSETS, 'ali_signature_logo.png'));
  const i = png.indexOf('IHDR');
  const width = png.readUInt32BE(i + 4);
  const shown = Number((SIG.match(/width="(\d+)"/) || [])[1]);
  assert.ok(shown > 0, 'the img has no width, so clients will guess');
  // 2x is the floor. The file Ali exported inline was 166px wide shown at 166px, which is 1x.
  assert.ok(width >= shown * 2, `logo is ${width}px for a ${shown}px slot; needs ${shown * 2}px`);
});

test('exactly one alt="Colaberry", which is what the send summary reports as html_signature', () => {
  assert.strictEqual(count(SIG, /alt="Colaberry"/g), 1);
});

test('it is a fragment, because sendAsAli nests it inside its own div', () => {
  for (const whole of [/<!doctype/i, /<html[\s>]/i, /<head[\s>]/i, /<body[\s>]/i]) {
    assert.doesNotMatch(SIG, whole, 'a whole document here produces nested <html> in every email');
  }
  assert.match(SIG.trim(), /^<table/i);
  assert.match(SIG.trim(), /<\/table>$/i);
  assert.strictEqual(count(SIG, /<table/gi), count(SIG, /<\/table>/gi));
  assert.strictEqual(count(SIG, /<td/gi), count(SIG, /<\/td>/gi));
  assert.strictEqual(count(SIG, /<tr[\s>]/gi), count(SIG, /<\/tr>/gi));
});

test('no em or en dash, the rule the body guard enforces and preflight rejects outright', () => {
  assert.doesNotMatch(SIG, /[—–]/);
  assert.doesNotMatch(PLAIN_SIG, /[—–]/);
});

/**
 * Only the buttons. The contact line's enterprise.colaberry.ai is a plain reference link whose text
 * IS the domain, and it has never been tagged; tagging it would show a long tracking URL on hover
 * under clean text. The buttons are the marketing surface, and the old single CTA carried these
 * three parameters, so dropping them on the redesign would have lost attribution silently.
 */
test('both call-to-action buttons carry the signature UTMs', () => {
  const buttons = [...SIG.matchAll(/bgcolor="[^"]*"[\s\S]*?<a href="(https?:[^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(buttons.length, 2, 'expected exactly two call-to-action buttons');
  for (const url of buttons) {
    assert.match(url, /utm_source=email/, `${url} has no utm_source, so its clicks are unattributable`);
    assert.match(url, /utm_medium=ali_personal/, url);
    assert.match(url, /utm_campaign=signature/, url);
  }
});

test('the contact line stays a bare mailto and a bare domain', () => {
  assert.match(SIG, /<a href="mailto:ali@colaberry\.com"/);
  assert.match(SIG, /<a href="https:\/\/enterprise\.colaberry\.ai"/);
});

test('links are real absolute URLs and never a click tracker', () => {
  for (const m of SIG.matchAll(/href="([^"]*)"/g)) {
    const u = m[1];
    assert.ok(/^(https:\/\/|mailto:)/.test(u), `link is not https or mailto: ${u}`);
    assert.doesNotMatch(u, /track\.colaberry\.com|mandrillapp\.com\/track/);
    assert.doesNotMatch(u, /\s/, `link contains whitespace: ${u}`);
  }
});

test('the plain-text half says everything the HTML half says', () => {
  // A reader on a text-only client must get the same offers, not a thinner signature.
  for (const line of ['Ali Muwwakkil', TITLE, 'Colaberry Inc.', 'We Build AI Systems. We Build AI Talent.', 'ali@colaberry.com', 'enterprise.colaberry.ai', 'myfreeaiclass.com']) {
    assert.ok(PLAIN_SIG.includes(line), `the plain-text signature is missing: ${line}`);
  }
  assert.doesNotMatch(PLAIN_SIG, /<[a-z/]/i, 'the plain-text signature contains markup');
});

test('a body carrying the title is still refused as an already-signed body', () => {
  // The guard keys on "Managing Director". Changing the title must not slip past it.
  const { bodyGuards } = require('./sendAsAli');
  const fails = bodyGuards(`Hi there,\n\nSomething.\n\nAli Muwwakkil\n${TITLE}`, { to: 'a@b.com', subject: 's' });
  assert.ok(fails.some((f) => /already contains a signature/.test(f)), fails.join(' | '));
});

// ---------------------------------------------------------------------------------------------
// The drift half. The kit that actually sends lives on the prod host and is copied up by hand, so
// the repo being right proves nothing on its own. EXPECTED_SIG_SHA256 is what makes a half-updated
// host stop instead of sending an old block; these keep that constant honest in the repo, which is
// the only place it can be kept honest automatically.
// ---------------------------------------------------------------------------------------------
const { EXPECTED_SIG_SHA256, sigFingerprint } = require('./sendAsAli');

test('the expected fingerprint matches the signature committed beside it', () => {
  assert.strictEqual(sigFingerprint(SIG), EXPECTED_SIG_SHA256,
    'ali_signature.html changed and EXPECTED_SIG_SHA256 in sendAsAli.js was not updated with it; every send would refuse');
});

test('the fingerprint ignores line endings, so a Windows checkout is not read as drift', () => {
  assert.strictEqual(sigFingerprint(SIG.replace(/\n/g, '\r\n')), sigFingerprint(SIG.replace(/\r\n/g, '\n')));
});

test('any edit to the signature changes the fingerprint', () => {
  assert.notStrictEqual(sigFingerprint(SIG.replace('Colaberry Inc.', 'Colaberry')), EXPECTED_SIG_SHA256);
});

test('verifyKit.sh exists, is read only, and names the three files that must move together', () => {
  const sh = fs.readFileSync(path.join(__dirname, 'verifyKit.sh'), 'utf8');
  for (const f of ['ali_signature.html', 'sendAsAli.js', 'ali_signature_logo.png']) assert.ok(sh.includes(f), f);
  // A verifier that writes is not a verifier. It must never mutate the host.
  assert.doesNotMatch(sh, /\bscp\s+[^\n]*\$HOST|\brm\s+-|\bdocker\s+(cp|exec)/);
  // Exit 0 must mean "checked and in sync", never "could not reach the host".
  assert.ok(sh.includes('exit 2'), 'unreachable host must not be reported as in sync');
});
