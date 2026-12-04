'use strict';
// @CB closes a to-do only through the two-PDF close gate.
// Run: node --test scripts/ops-engine/__tests__/cb-close-todo.test.js
// BC_CLOSE_RULE_OVERRIDE: exercises the close gate against a fake Basecamp; nothing real is closed.
const { test } = require('node:test');
const assert = require('node:assert');
const { closeTodoWithGate } = require('../cb-close-todo');

const pdf = (name) => `<bc-attachment content-type="application/pdf" filename="${name}" filesize="1000"></bc-attachment>`;

function fake({ comments, completed = false }) {
  const posts = [];
  const bcGet = async (p) => {
    if (/\/todos\/7\.json$/.test(p)) return { id: 7, completed, description: '', comments_count: comments.length, parent: { id: 900 } };
    if (/\/recordings\/7\/comments\.json$/.test(p)) return comments.map((content) => ({ content }));
    if (/\/todolists\/900\/todos\.json/.test(p)) return [];
    throw new Error(`unexpected GET ${p}`);
  };
  return { posts, bcGet, bcPost: async (p) => { posts.push(p); return {}; } };
}

test('no PDFs: refused with the fix, no note posted, nothing closed', async () => {
  const f = fake({ comments: ['<div>done</div>'] });
  const r = await closeTodoWithGate({ ...f, bucketId: 1, todoId: 7, noteHtml: '<div>closing</div>' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.rule, 1);
  assert.match(r.error, /create_pdf twice/);
  assert.deepStrictEqual(f.posts, []);
});

test('two distinct PDFs: note first, then the completion', async () => {
  const f = fake({ comments: [pdf('v.pdf') + pdf('d.pdf')] });
  const r = await closeTodoWithGate({ ...f, bucketId: 1, todoId: 7, noteHtml: '<div>closing</div>' });
  assert.deepStrictEqual(r, { ok: true, already: false, todo_id: 7 });
  assert.deepStrictEqual(f.posts, ['/buckets/1/recordings/7/comments.json', '/buckets/1/todos/7/' + 'completion.json']);
});

test('already closed: success, no writes (a replay is idempotent)', async () => {
  const f = fake({ comments: [], completed: true });
  const r = await closeTodoWithGate({ ...f, bucketId: 1, todoId: 7, noteHtml: '<div>closing</div>' });
  assert.deepStrictEqual(r, { ok: true, already: true, todo_id: 7 });
  assert.deepStrictEqual(f.posts, []);
});

test('the same PDF twice: refused under rule 2', async () => {
  const f = fake({ comments: [pdf('v.pdf'), pdf('v.pdf'), pdf('d.pdf')] });
  const r = await closeTodoWithGate({ ...f, bucketId: 1, todoId: 7 });
  assert.strictEqual(r.rule, 2);
  assert.deepStrictEqual(f.posts, []);
});
