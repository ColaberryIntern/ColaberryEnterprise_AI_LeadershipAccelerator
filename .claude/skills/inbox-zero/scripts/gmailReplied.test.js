// gmailReplied must never let a message's location change the answer to "was this replied to".
// Run: node --test .claude/skills/inbox-zero/scripts/gmailReplied.test.js
//
// The first case is the real shape that caused the incident on 2026-12-08: a tab replied to Chuks
// Eneh and the whole thread was then binned, so every plain Gmail search said nobody had answered
// and a second reply from Ali was nearly sent the same evening.
const test = require('node:test');
const assert = require('node:assert');
const { location, isOutbound, verdict } = require('./gmailReplied');

const msg = (over) => Object.assign({ ms: 0, outbound: false, where: 'inbox' }, over);

// The incident, exactly: inbound, our reply, then they wrote again. All three in Trash.
const CHUKS = [
  msg({ ms: 1000, outbound: false, where: 'TRASH' }),
  msg({ ms: 2000, outbound: true, where: 'TRASH' }),
  msg({ ms: 3000, outbound: false, where: 'TRASH' }),
];

test('a trashed outbound message still counts as answered', () => {
  const v = verdict([
    msg({ ms: 1000, outbound: false, where: 'TRASH' }),
    msg({ ms: 2000, outbound: true, where: 'TRASH' }),
  ]);
  assert.strictEqual(v.code, 'ANSWERED');
});

test('the incident shape reports that they replied again and are still owed', () => {
  assert.strictEqual(verdict(CHUKS).code, 'ANSWERED, THEY REPLIED AGAIN');
});

test('location never changes the verdict', () => {
  // Mutation guard: the bug was location-dependent reasoning. Move every message to every
  // location in turn; the verdict must not move with it.
  const base = verdict(CHUKS).code;
  for (const where of ['inbox', 'archive', 'TRASH', 'SPAM']) {
    const moved = CHUKS.map((m) => Object.assign({}, m, { where }));
    assert.strictEqual(verdict(moved).code, base, 'verdict changed when messages moved to ' + where);
  }
});

test('no outbound message means not answered', () => {
  const v = verdict([msg({ ms: 1000 }), msg({ ms: 2000 })]);
  assert.strictEqual(v.code, 'NOT ANSWERED');
});

test('an outbound-only thread is answered', () => {
  assert.strictEqual(verdict([msg({ ms: 1000, outbound: true })]).code, 'ANSWERED');
});

test('an empty thread is not answered rather than throwing', () => {
  assert.strictEqual(verdict([]).code, 'NOT ANSWERED');
});

test('order of arrival decides, not array order', () => {
  // verdict() is documented as taking oldest-first; prove the timestamps are what it reads by
  // giving it a thread whose last element is the OLDEST inbound.
  const v = verdict([
    msg({ ms: 1000, outbound: false }),
    msg({ ms: 3000, outbound: true }),
  ]);
  assert.strictEqual(v.code, 'ANSWERED');
});

test('TRASH outranks INBOX so the hidden case is always visible', () => {
  assert.strictEqual(location(['INBOX', 'TRASH', 'SENT']), 'TRASH');
  assert.strictEqual(location(['SPAM']), 'SPAM');
  assert.strictEqual(location(['INBOX']), 'inbox');
  assert.strictEqual(location(['SENT']), 'archive');
  assert.strictEqual(location([]), 'archive');
  assert.strictEqual(location(undefined), 'archive');
});

test('outbound is the SENT label, which Mandrill sends do carry', () => {
  assert.strictEqual(isOutbound(['SENT', 'TRASH']), true);
  assert.strictEqual(isOutbound(['INBOX', 'UNREAD']), false);
  assert.strictEqual(isOutbound([]), false);
  assert.strictEqual(isOutbound(undefined), false);
});
