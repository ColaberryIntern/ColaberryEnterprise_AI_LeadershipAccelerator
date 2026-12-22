'use strict';
// PF3.2: what wakes CB System, and when it may close a to-do it did not create.
// Run: node --test scripts/ops-engine/__tests__/cb-mention.test.js
//
// Fixtures are the real comment shapes behind the incidents: CB woke on "Filed in CB Artifacts"
// and on "CB will escalate to Ali at 5 days" (both posted in Ali's voice by automation) and,
// four times between 2026-11-19 and 2026-12-15, completed a to-do nobody had asked it to close.

process.env.BASECAMP_ACCESS_TOKEN = process.env.BASECAMP_ACCESS_TOKEN || 'test-token';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { isCBMention, isRealCbMention, isAddressedToCb, asksToClose, closePermission, CB_SYSTEM_ID } = require('../cb-mention');

// A Basecamp sgid is base64 of a Rails-signed gid followed by "--<digest>".
function sgidFor(personId) {
  const inner = `\u0004\b{\u0006I\"\u000b_rails\u0006:\u0006ET{\u0007I\"\tdata\u0006;\u0000TI\"\u001egid://bc3/Person/${personId}\u0006;\u0000TI\"\bpur\u0006;\u0000TI\"\u000fattachable\u0006;\u0000T`;
  return Buffer.from(inner, 'latin1').toString('base64') + '--5731859d2638f24132b65301049143ec8cdbf432';
}
const mentionOf = (personId, name) => `<bc-attachment sgid="${sgidFor(personId)}" content-type="application/vnd.basecamp.mention" content="&lt;bc-mention class=&quot;mentionable-person&quot;&gt;${name}&lt;/bc-mention&gt;">${name}</bc-attachment>`;
const ALEEM = 47335967;

// Verbatim shapes of the comments that woke CB without asking it anything.
const FILED = '<div>TAKEAWAY: both fixes are live. The one thing this does not fix is named below.</div><div>Filed in CB Artifacts: RI14-2-measurement-visual.pdf</div>';
const ESCALATE = '<div><strong style="color:#b45309">3 days overdue</strong> - due 2026-11-20. Owner: Taiwo Oludimimu.</div>\n<div>Please post a status update here or reassign. CB will escalate to Ali at 5 days if no movement.</div>';
const QUEUED = '<div>[FOLLOWUP for next Claude Code session] Map personas to website. Queued by CB System (invocation cb-1782829084320-g1a2b3)</div>';
const ACCESSIBLE = '<div>Weekly audit: AI-tier execution across CB-accessible BC projects (no blockers).</div>';

// --- Happy path -------------------------------------------------------------
test('a real @mention of CB System wakes it (sgid names Person 37708014)', () => {
  const c = `<div>${mentionOf(CB_SYSTEM_ID, 'CB')} can you draft the reply?</div>`;
  assert.equal(isRealCbMention(c), true);
  assert.equal(isCBMention(c), true);
});

test('a raw /Person/37708014 marker in the mention tag also counts', () => {
  const c = '<div><bc-attachment sgid="zzz" content-type="application/vnd.basecamp.mention" href="/Person/37708014">CB</bc-attachment> close this please</div>';
  assert.equal(isRealCbMention(c), true);
});

test('plain text addressed to CB at the start wakes it', () => {
  for (const c of ['<div>CB, can you draft a reply to this?</div>', '<div>CB System grep: handleOpenEnded</div>', '<div>@CB please add bid 5</div>', '<div>Hey CB, summarize this thread</div>', '<div>Thanks CB - now email me the summary</div>']) {
    assert.equal(isCBMention(c), true, c);
  }
});

test('a typed "@CB System" anywhere is deliberate and wakes it', () => {
  assert.equal(isAddressedToCb("<div>Sohail Syed's Claude Code. Ali @CB System - Phase 2 strategy attached.</div>"), true);
});

// --- Failure path: the incidents --------------------------------------------
test('"Filed in CB Artifacts" does not wake CB', () => {
  assert.equal(isCBMention(FILED), false);
});

test('"CB will escalate to Ali at 5 days" does not wake CB', () => {
  assert.equal(isCBMention(ESCALATE), false);
});

test('CB naming itself in automated text does not wake it', () => {
  assert.equal(isCBMention(QUEUED), false);
  assert.equal(isCBMention(ACCESSIBLE), false);
  assert.equal(isCBMention('<div>A correction to my comment above: CB did NOT move the date.</div>'), false);
});

test('an @mention of someone else is not a CB mention, even next to the letters CB', () => {
  const c = `<div>${mentionOf(ALEEM, 'Aleem')} the CB System resolver is fine now.</div>`;
  assert.equal(isRealCbMention(c), false);
  assert.equal(isCBMention(c), false);
});

test('a malformed sgid is not a mention and does not throw', () => {
  const c = '<div><bc-attachment sgid="%%%not-base64%%%" content-type="application/vnd.basecamp.mention">x</bc-attachment> hello</div>';
  assert.equal(isRealCbMention(c), false);
});

// --- Boundaries --------------------------------------------------------------
test('empty, null and tag-only content never wake CB', () => {
  for (const c of ['', null, undefined, '<div></div>', '<div>&nbsp;</div>']) assert.equal(isCBMention(c), false);
});

test('CB inside a larger word never counts (CBC, FCB, cb-platforms.png)', () => {
  for (const c of ['<div>CBC report attached</div>', '<div>FCB is the vendor</div>', '<div>cb-platforms.png for your review</div>', '<div>@CBC please</div>']) {
    assert.equal(isCBMention(c), false, c);
  }
});

test('an email address with @cb is not a typed mention', () => {
  assert.equal(isAddressedToCb('<div>mail sam@CB System docs</div>'), false);
});

// --- Close requests ------------------------------------------------------------
test('explicit close requests are recognized', () => {
  for (const t of ['CB please close this', 'close the task', 'mark it done', 'mark this as complete', 'check this off', 'CB Ali After several calls I am closing this ticket.', 'this can be closed', 'ok to close']) {
    assert.equal(asksToClose(t), true, t);
  }
});

test('negations and questions are never close requests (attempt 1 found these permitted)', () => {
  for (const t of ['CB, do not close this', "CB please don't close this yet", 'CB, never close this ticket', 'CB can you check whether we should close this?', 'CB should I close this?', 'CB should I close this', 'CB, why did you close this?', 'CB do NOT mark it done', 'CB is this ok to close?', 'this should not be closed', 'Wait, close this after the review']) {
    assert.equal(asksToClose(t), false, t);
  }
});

test('"complete this" meaning fill it in is not a close (real comment, 2026-12-02)', () => {
  const VOID_CHECK = '<div>Hi, please find attached the Direct Deposit form. Please complete this and also provide a void check.</div>';
  assert.equal(asksToClose(VOID_CHECK), false);
  assert.equal(closePermission({ todoCreatorId: 17454835, triggerHtml: VOID_CHECK }).ok, false);
  assert.equal(asksToClose('Please complete the task now'), true);
});

test('a question mark alone makes it a question (no question word to lean on)', () => {
  for (const t of ['CB, ok to close?', 'CB close this?', 'Mark it done?']) assert.equal(asksToClose(t), false, t);
});

test('a close request in a later sentence still counts after an unrelated negation', () => {
  assert.equal(asksToClose('CB, the client did not reply. Close this.'), true);
});

test('statements that merely contain close words are not requests', () => {
  for (const t of [FILED, ESCALATE, 'the build is complete', 'CB will close it', "I'll complete this tomorrow", 'closing remarks below', 'Course complete', 'how to close the gap']) {
    assert.equal(asksToClose(t), false, t);
  }
});

test('closePermission: CB may always close its own to-do', () => {
  assert.deepEqual(closePermission({ todoCreatorId: CB_SYSTEM_ID, triggerHtml: FILED }), { ok: true, reason: 'created_by_cb' });
});

test('closePermission: someone else\'s to-do needs an explicit ask', () => {
  assert.equal(closePermission({ todoCreatorId: 17454835, triggerHtml: FILED }).ok, false);
  assert.equal(closePermission({ todoCreatorId: 17454835, triggerHtml: `<div>${mentionOf(CB_SYSTEM_ID, 'CB')} close this</div>` }).ok, true);
  assert.equal(closePermission({ todoCreatorId: undefined, triggerHtml: '' }).ok, false);
});

// --- complete_todo end to end (gate stubbed) ---------------------------------
// The 2-PDF gate (scripts/lib/bcCloseGate) is stubbed so these tests exercise the real
// cb-close-todo.js guard and the real handler wiring, and nothing reaches Basecamp.
const gateCalls = [];
const gatePath = require.resolve(path.resolve(__dirname, '../../lib/bcCloseGate'));
require.cache[gatePath] = { id: gatePath, filename: gatePath, loaded: true, exports: {
  checkClose: async () => ({ ok: true }),
  closeWithGate: async (_api, _bucket, todoId) => { gateCalls.push(todoId); return { ok: true }; },
} };

function loadImpls({ creatorId, triggerHtml, recId = 555, todoLookupFails = false }) {
  gateCalls.length = 0;
  const { buildToolImpls } = require('../cb-system-handler');
  const bcGet = async (p) => {
    if (todoLookupFails) throw new Error('GET -> 500');
    if (/\/todos\/\d+\.json$/.test(p)) return { id: Number(p.match(/(\d+)\.json$/)[1]), creator: { id: creatorId } };
    throw new Error('unexpected GET ' + p);
  };
  const bcPost = async () => { throw new Error('no post expected'); };
  const built = buildToolImpls({ bcGet, bcPost, bucketId: 1, recId, mention: () => '@x', requesterRef: null, invocationId: 'test', requesterId: 17454835, requesterName: 'Ali', aliId: 17454835, triggerHtml });
  return { impls: built.impls || built, sideEffects: built.sideEffects, gateCalls };
}

test('complete_todo refuses an unrequested close of someone else\'s to-do (the incident)', async () => {
  const { impls, gateCalls, sideEffects } = loadImpls({ creatorId: 17454835, triggerHtml: FILED });
  const r = await impls.complete_todo({});
  assert.equal(r.ok, false);
  assert.match(r.error, /not created by CB System/);
  assert.deepEqual(gateCalls, []);
  assert.equal(sideEffects.completedTodoId, undefined);
});

test('complete_todo closes CB\'s own to-do through the 2-PDF gate', async () => {
  const { impls, gateCalls } = loadImpls({ creatorId: CB_SYSTEM_ID, triggerHtml: '<div>CB, status?</div>' });
  const r = await impls.complete_todo({});
  assert.equal(r.ok, true);
  assert.deepEqual(gateCalls, [555]);
});

test('complete_todo honors an explicit @CB close request on someone else\'s to-do', async () => {
  const { impls, gateCalls } = loadImpls({ creatorId: ALEEM, triggerHtml: `<div>${mentionOf(CB_SYSTEM_ID, 'CB')} please mark this done</div>` });
  assert.equal((await impls.complete_todo({})).ok, true);
  assert.deepEqual(gateCalls, [555]);
});

test('an explicit close request applies to its own thread only, not another to-do id', async () => {
  const { impls, gateCalls } = loadImpls({ creatorId: ALEEM, triggerHtml: '<div>CB, close this</div>' });
  assert.equal((await impls.complete_todo({ todo_id: 999 })).ok, false);
  assert.deepEqual(gateCalls, []);
});

test('complete_todo refuses when the to-do lookup fails (fail closed)', async () => {
  const { impls, gateCalls } = loadImpls({ creatorId: CB_SYSTEM_ID, triggerHtml: '<div>CB close this</div>', todoLookupFails: true });
  assert.equal((await impls.complete_todo({})).ok, false);
  assert.deepEqual(gateCalls, []);
});

// --- Idempotency ----------------------------------------------------------------
test('the detectors are pure: same input, same answer, no state carried between calls', () => {
  const real = `<div>${mentionOf(CB_SYSTEM_ID, 'CB')} hi</div>`;
  for (let i = 0; i < 3; i++) {
    assert.equal(isCBMention(real), true);
    assert.equal(isCBMention(FILED), false);
    assert.equal(asksToClose('close this'), true);
  }
});

test('a repeated refused close stays refused and never reaches the gate', async () => {
  const { impls, gateCalls } = loadImpls({ creatorId: 17454835, triggerHtml: ESCALATE });
  assert.equal((await impls.complete_todo({})).ok, false);
  assert.equal((await impls.complete_todo({})).ok, false);
  assert.deepEqual(gateCalls, []);
});
