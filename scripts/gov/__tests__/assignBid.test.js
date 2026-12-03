// node --test scripts/gov/__tests__/  - the CLI's transport pieces (no ssh is run). Session CC-20261202-goul.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildBundle, REMOTE_CMD, DEPLOY_BUSY_EXIT } = require('../assignBid');

test('the remote command is a fixed string with a deploy guard before docker exec', () => {
  assert.equal(REMOTE_CMD, 'if pgrep -f "[d]eploy-prod.sh" >/dev/null; then echo GOVBUSY; exit 75; fi; docker exec -i accelerator-backend node -');
  assert.equal(DEPLOY_BUSY_EXIT, 75);
});

test('the deploy guard cannot match its own command line (the first version did and reported a deploy forever)', () => {
  const pattern = new RegExp('[d]eploy-prod.sh');
  assert.equal(pattern.test(REMOTE_CMD), false, 'the shell running the guard is not mistaken for a deploy');
  assert.equal(pattern.test('bash ./scripts/deploy-prod.sh backend nginx'), true, 'a real deploy still matches');
});

test('buildBundle carries hostile input as inert JSON data, never as code', () => {
  const hostile = { mode: 'assign', key: "gws:x';process.exit(9);//\n*/`$(reboot)`", assignee: 'a"b', actor: 'ali@colaberry.com', go: '0' };
  const bundle = buildBundle(hostile);
  const line = bundle.split('\n').find((l) => l.startsWith(';globalThis.__GA = '));
  assert.ok(line, 'one input line');
  const ctx = { globalThis: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(line, ctx);
  assert.equal(JSON.stringify(ctx.__GA), JSON.stringify(hostile), 'round-trips exactly, nothing executed'); // cross-realm: compare by value
});

test('the bundle starts with the core and ends with the remote script', () => {
  const b = buildBundle({ mode: 'interns', actor: 'ali@colaberry.com' });
  assert.ok(b.indexOf('GovAssignCore') < b.indexOf('__GA') && b.indexOf('__GA') < b.indexOf("service: 'gov-assign'"));
});
