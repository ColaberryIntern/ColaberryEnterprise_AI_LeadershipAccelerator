// node --test .claude/skills/gov-pursuit-morning/scripts/__tests__/  - the dead-token guard.
// Session CC-20261212-mmvv. loadAdminToken exits the process on a bad token, so every case runs
// in a child process and asserts on its exit code and output. No network, no deps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GUARD = path.join(__dirname, '..', 'tokenGuard.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokguard-'));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(claims) + '.sig';
const now = () => Math.floor(Date.now() / 1000);

function run(contents) {
  const file = path.join(dir, Math.random().toString(36).slice(2) + '.txt');
  if (contents !== null) fs.writeFileSync(file, contents);
  const code = `const t=require(${JSON.stringify(GUARD)}).loadAdminToken(${JSON.stringify(file)});process.stdout.write('\\nRETURNED:'+t.length);`;
  return spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
}

test('a valid admin token with time left is returned, trimmed, and its expiry is printed', () => {
  const tok = jwt({ role: 'super_admin', exp: now() + 7200 });
  const r = run(tok + '\n');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /admin token ok: expires .* CT \(1\d\d min left\)/);
  assert.match(r.stdout, new RegExp('RETURNED:' + tok.length + '$'));
});

test('an expired token exits 3 before anything runs (the 2026-12-02 failure)', () => {
  const r = run(jwt({ role: 'super_admin', exp: now() - 60 }));
  assert.equal(r.status, 3);
  assert.match(r.stderr, /ADMIN TOKEN UNUSABLE: expired/);
  assert.match(r.stderr, /Nothing was uploaded or recorded/);
  assert.doesNotMatch(r.stdout, /RETURNED/);
});

test('a token too close to expiry to finish a run is refused', () => {
  const r = run(jwt({ role: 'super_admin', exp: now() + 300 }));
  assert.equal(r.status, 3);
  assert.match(r.stderr, /too close to finish a run/);
});

test('the participant (non-admin) token is refused with the reason', () => {
  const r = run(jwt({ role: 'participant', exp: now() + 7200 }));
  assert.equal(r.status, 3);
  assert.match(r.stderr, /not an admin token/);
});

test('a missing file and a non-JWT are both refused, not crashed on', () => {
  const missing = run(null);
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /cannot read/);
  const junk = run('not-a-token');
  assert.equal(junk.status, 3);
  assert.match(junk.stderr, /not a JWT/);
});

test('the token itself is never printed', () => {
  const tok = jwt({ role: 'super_admin', exp: now() - 60, marker: 'ZZSECRETZZ' });
  const r = run(tok);
  assert.doesNotMatch(r.stdout + r.stderr, /ZZSECRETZZ|eyJ/);
});
