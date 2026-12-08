// node --test scripts/gov/__tests__/  - pure tests for the "Run the check now" page (GV1.1/GV1.2). Session CC-20261205-sch1.
const test = require('node:test');
const assert = require('node:assert/strict');
const Page = require('../checkNowPage');

const K1 = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const K2 = 'gws:11111111-2222-4333-8444-555555555555';

test('keysFrom finds every bid key in run.json / matched.json, deduped, case folded', () => {
  const run = { zips: [{ gws: K1 }, { gws: K2.toUpperCase().replace('GWS', 'gws') }], read: [{ key: K1 }] };
  assert.deepEqual(Page.keysFrom(run), [K1, K2]);
  assert.deepEqual(Page.keysFrom('no keys here'), []);
  assert.deepEqual(Page.keysFrom(undefined), []);
});

test('keysFrom caps at 50', () => {
  const many = Array.from({ length: 60 }, (_, i) => `gws:${String(i).padStart(8, '0')}-2222-4333-8444-555555555555`);
  assert.equal(Page.keysFrom(many).length, 50);
});

test('allSettled is false while any bid is checking, and for an empty list', () => {
  assert.equal(Page.allSettled([{ band: 'recommended' }, { band: 'checking' }]), false);
  assert.equal(Page.allSettled([{ band: 'recommended' }, { band: 'pass' }, { band: 'no_zip' }]), true);
  assert.equal(Page.allSettled([]), false);
});

test('renderPage groups by band, shows counts and the action, escapes hostile text', () => {
  const html = Page.renderPage([
    { key: K1, band: 'recommended', title: '<script>alert(1)</script>', agency: 'City & County', reasons: ['Good "fit"'], daysLeft: 9, closeDate: '2026-12-17', coveragePct: 72.4 },
    { key: K2, band: 'pass', title: 'Paving', reasons: ['Construction'], daysLeft: null },
  ], { when: '12/8 10:00 CT' });
  assert.match(html, /Recommended for submission \(1\)/);
  assert.match(html, /Pass \(1\)/);
  assert.doesNotMatch(html, /Maybe: needs your read \(/);
  assert.match(html, /press Assign/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /City &amp; County/);
  assert.match(html, /72% match/);
  assert.match(html, /9 days left/);
  assert.match(html, /deadline unknown/);
});

test('renderPage says when some bids are still checking', () => {
  assert.match(Page.renderPage([{ key: K1, band: 'checking', reasons: ['running'] }]), /still checking/);
});

test('GV1.2: every card carries a Brief link to that bid\'s workspace (escaped key, given base, production by default)', () => {
  const html = Page.renderPage([{ key: K1, band: 'recommended', title: 'A', reasons: [] }, { key: K2, band: 'pass', title: 'B', reasons: [] }],
    { base: 'https://staging.example/' });
  assert.equal((html.match(/>Brief<\/a>/g) || []).length, 2);
  assert.ok(html.includes('href="https://staging.example/admin/gov-qualification?gws=' + encodeURIComponent(K1) + '"'));
  assert.equal(Page.briefUrl(undefined, K2), 'https://enterprise.colaberry.ai/admin/gov-qualification?gws=' + encodeURIComponent(K2));
});

test('GV1.1: a check that failed or is exhausted renders "Check failed: <reason>, retry"', () => {
  const html = Page.renderPage([
    { key: K1, band: 'checking', title: 'Failed start', reasons: [] },
    { key: K2, band: 'maybe', title: 'Exhausted', reasons: [] },
  ], { starts: [{ key: K1, state: 'failed', errorClass: 'TimeoutError' }, { key: K2, state: 'exhausted' }] });
  assert.match(html, /Check failed: it could not start \(TimeoutError\), retry: run checkNow\.js again\./);
  assert.match(html, /Check failed: every attempt on this ZIP is used up, retry: upload the ZIP again/);
  // a status read failure (the server's errorClass on the row) says the same, and a healthy start says nothing
  assert.match(Page.failureLine(null, { errorClass: 'SequelizeConnectionError' }), /^Check failed: the result could not be read \(SequelizeConnectionError\), retry/);
  assert.equal(Page.failureLine({ state: 'started' }, { band: 'checking' }), null);
  assert.equal(Page.failureLine({ state: 'done' }, { band: 'recommended' }), null);
  assert.doesNotMatch(Page.renderPage([{ key: K1, band: 'recommended', reasons: [] }], { starts: [{ key: K1, state: 'started' }] }), /Check failed/);
});

test('the failure reason is escaped', () => {
  assert.match(Page.renderPage([{ key: K1, band: 'checking', reasons: [] }], { starts: [{ key: K1, state: 'failed', errorClass: '<img onerror=x>' }] }), /\(&lt;img onerror=x&gt;\)/);
});
