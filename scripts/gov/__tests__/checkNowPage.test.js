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
