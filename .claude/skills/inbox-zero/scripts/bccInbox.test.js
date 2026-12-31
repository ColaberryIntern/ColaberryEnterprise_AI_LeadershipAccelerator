// The copy of mail sent as Ali must land in his inbox (Ali, 2026-12-31). Gmail files a self-bcc under
// Sent only, so sendAsAli adds INBOX after the send. Run: node --test .claude/skills/inbox-zero/scripts/bccInbox.test.js
const test = require('node:test');
const assert = require('node:assert');
const { bccCopyToInbox } = require('./sendAsAli');

function fakeGmail(listAnswers) {
  const calls = { list: [], modify: [] };
  let n = 0;
  return {
    calls,
    users: {
      messages: {
        list: async (q) => { calls.list.push(q); const ids = listAnswers[Math.min(n++, listAnswers.length - 1)]; return { data: ids.length ? { messages: ids.map((id) => ({ id })) } : {} }; },
        modify: async (m) => { calls.modify.push(m); return { data: {} }; },
      },
    },
  };
}

const FAST = { attempts: 3, waitMs: 1 };

test('adds INBOX to the delivered copy, searching by the bare Message-ID', async () => {
  const g = fakeGmail([['abc']]);
  const r = await bccCopyToInbox('<x1@colaberry.com>', g, FAST);
  assert.deepStrictEqual(r, { inbox: 'added', ids: ['abc'] });
  assert.strictEqual(g.calls.list[0].q, 'rfc822msgid:x1@colaberry.com');
  assert.deepStrictEqual(g.calls.modify[0], { userId: 'me', id: 'abc', requestBody: { addLabelIds: ['INBOX'] } });
});

test('waits for delivery: found on a later attempt', async () => {
  const g = fakeGmail([[], [], ['late']]);
  const r = await bccCopyToInbox('<x2@colaberry.com>', g, FAST);
  assert.strictEqual(r.inbox, 'added');
  assert.strictEqual(g.calls.list.length, 3);
});

test('gives up after the bounded attempts and says so, never throws', async () => {
  const g = fakeGmail([[]]);
  const r = await bccCopyToInbox('<x3@colaberry.com>', g, FAST);
  assert.strictEqual(r.inbox, 'not_found');
  assert.strictEqual(g.calls.list.length, 3);
  assert.strictEqual(g.calls.modify.length, 0);
});

test('no Message-ID: does not search', async () => {
  const g = fakeGmail([['should-not-be-used']]);
  assert.deepStrictEqual(await bccCopyToInbox('', g, FAST), { inbox: 'no_message_id' });
  assert.strictEqual(g.calls.list.length, 0);
});

test('labels every copy Gmail holds for that Message-ID', async () => {
  const g = fakeGmail([['sent-copy', 'bcc-copy']]);
  const r = await bccCopyToInbox('<x4@colaberry.com>', g, FAST);
  assert.deepStrictEqual(r.ids, ['sent-copy', 'bcc-copy']);
  assert.strictEqual(g.calls.modify.length, 2);
});
