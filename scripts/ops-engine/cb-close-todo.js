'use strict';
/**
 * cb-close-todo: how @CB closes a Basecamp to-do. Only through the two-PDF close gate (Ali, 2026-12-04: "You can't
 * close tickets without 2 visual html's converted to pdf's"), the same rules as every other close path.
 *
 * Order matters: check first, so a refused close never leaves a "closing this todo" note behind; then post the note;
 * then close through the gate (which checks again, in case the to-do changed in between). A refusal comes back as
 * { ok: false, rule, error } with the gate's reason and what to do about it (create_pdf twice, then try again), so
 * the model can fix it in the same turn instead of telling the requester it closed.
 *
 * Failure modes: a Basecamp read/write error throws to the caller (cb-system-handler turns it into { ok: false }).
 * Retries: none here; the caller's tool loop decides. Idempotent: an already-closed to-do is { ok: true, already }.
 */
const path = require('path');
const { checkClose, closeWithGate } = require(path.resolve(__dirname, '../lib/bcCloseGate'));

const HOW_TO_FIX = 'Attach two different PDFs to this to-do first (a one-page visual and a document: call create_pdf twice), then call complete_todo again. Do not tell anyone it is closed.';

async function closeTodoWithGate({ bcGet, bcPost, bcGetAll, bucketId, todoId, noteHtml }) {
  const api = { get: bcGet, getAll: bcGetAll, post: bcPost };
  const pre = await checkClose(api, bucketId, todoId);
  if (!pre.ok) return { ok: false, rule: pre.rule, error: `Close gate refused: ${pre.reason} ${HOW_TO_FIX}` };
  if (pre.already) return { ok: true, already: true, todo_id: todoId };
  if (noteHtml) await bcPost(`/buckets/${bucketId}/recordings/${todoId}/comments.json`, { content: noteHtml });
  const r = await closeWithGate(api, bucketId, todoId);
  if (!r.ok) return { ok: false, rule: r.rule, error: `Close gate refused: ${r.reason} ${HOW_TO_FIX}` };
  return { ok: true, already: r.already, todo_id: todoId };
}

module.exports = { closeTodoWithGate, HOW_TO_FIX };
