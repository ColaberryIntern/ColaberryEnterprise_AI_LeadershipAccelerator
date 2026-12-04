/**
 * bcCloseGate: the Basecamp two-PDF close gate for plain-JS scripts that run on the host or with their own token
 * (Ali, 2026-12-04: "You can't close tickets without 2 visual html's converted to pdf's").
 *
 * BC_CLOSE_RULE_OVERRIDE: this file IS the gate (the JS twin of backend/src/services/ops/basecampTickets.ts
 * checkClose/closeTicket, which the compiled backend uses). It is the only JS file allowed to call the completion
 * endpoint; scripts/lint-bc-close.js allowlists it. backend/src/services/ops/__tests__/bcCloseGateParity.test.ts runs
 * both on the same fixtures and fails if their verdicts differ, so the two cannot drift.
 *
 * Rules: (1) at least 2 distinct PDFs on the to-do, (2) no PDF twice on it, (3) no PDF more than 3 times across its
 * list. Identity = lower-cased file name + file size, else the blob id; an unidentifiable attachment refuses.
 *
 * api = { get(path), getAll?(path), post(path, body) } using the caller's own token and timeouts. Without getAll, get
 * is used (one page only; fine for a to-do's comments under one page, and the rule-3 count can then only undercount).
 *
 *   const { closeWithGate } = require('<repo>/scripts/lib/bcCloseGate');
 *   const r = await closeWithGate(api, bucketId, todoId);   // { ok: true, already } | { ok: false, rule, reason }
 */
const MIN_PDFS_PER_TASK = 2;
const MAX_USES_PER_TASK = 1;
const MAX_USES_PER_LIST = 3;

function extractPdfAttachments(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<bc-attachment\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (n) => (tag.match(new RegExp(`${n}="([^"]*)"`, 'i')) || [])[1] || '';
    const filename = attr('filename');
    const url = attr('url') || attr('href') || attr('download-url');
    if (!attr('content-type').toLowerCase().includes('pdf') && !/\.pdf$/i.test(filename)) continue;
    out.push({ filename, filesize: Number(attr('filesize')) || 0, blob: (url.match(/\/blobs\/([0-9a-f-]{36})\//i) || [])[1] || '' });
  }
  return out;
}

function pdfIdentity(p) {
  const name = String(p.filename || '').trim().toLowerCase();
  if (name && p.filesize > 0) return `${name}:${p.filesize}`;
  return p.blob ? `blob:${p.blob}` : null;
}

const all = (api, path) => (api.getAll ? api.getAll(path) : api.get(path));

async function pdfsIn(api, project, todo) {
  const found = extractPdfAttachments(todo.description);
  if (todo.comments_count === 0) return found;
  for (const c of (await all(api, `/buckets/${project}/recordings/${todo.id}/comments.json`)) || []) found.push(...extractPdfAttachments(c.content));
  return found;
}

const refuse = (rule, reason) => ({ ok: false, rule, reason });

/** The three rules, without closing. Same verdicts and wording as basecampTickets.checkClose. */
async function checkClose(api, project, todoId) {
  const todo = await api.get(`/buckets/${project}/todos/${todoId}.json`);
  if (todo.completed) return { ok: true, already: true };
  const pdfs = await pdfsIn(api, project, todo);
  if (pdfs.length < MIN_PDFS_PER_TASK) return refuse(1, `A to-do needs at least ${MIN_PDFS_PER_TASK} visual PDFs to close; this one has ${pdfs.length}.`);
  const perTask = new Map();
  for (const p of pdfs) {
    const id = pdfIdentity(p);
    if (!id) return refuse('unidentified', 'An attachment has neither a file name with a size nor a blob id, so it cannot be identified.');
    perTask.set(id, (perTask.get(id) || 0) + 1);
  }
  const twice = [...perTask].filter(([, n]) => n > MAX_USES_PER_TASK);
  if (twice.length) return refuse(2, `The same PDF may appear at most once on a to-do. Repeated: ${twice.map(([h, n]) => `${h} x${n}`).join(', ')}.`);
  if (perTask.size < MIN_PDFS_PER_TASK) return refuse(1, `${pdfs.length} attachments are only ${perTask.size} distinct PDF(s).`);
  const listId = todo.parent && todo.parent.id;
  if (!listId) return refuse('no_list', 'Could not tell which list this to-do is on, so rule 3 cannot be checked.');
  const base = `/buckets/${project}/todolists/${listId}/todos.json`;
  const siblings = [...((await all(api, base)) || []), ...((await all(api, `${base}?completed=true`)) || [])];
  const usage = new Map([...perTask.keys()].map((h) => [h, 0]));
  const seen = new Set();
  for (const s of siblings) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    for (const p of await pdfsIn(api, project, s)) {
      const h = pdfIdentity(p);
      if (h && usage.has(h)) usage.set(h, usage.get(h) + 1);
    }
  }
  const over = [...usage].filter(([, n]) => n > MAX_USES_PER_LIST);
  if (over.length) return refuse(3, `A PDF may be used at most ${MAX_USES_PER_LIST} times across one list. Over: ${over.map(([h, n]) => `${h} used ${n}`).join(', ')}.`);
  return { ok: true, already: false };
}

/** Close only if checkClose passes. A refusal leaves the to-do open and comes back to the caller to report. */
async function closeWithGate(api, project, todoId) {
  const verdict = await checkClose(api, project, todoId);
  if (!verdict.ok || verdict.already) return verdict;
  await api.post(`/buckets/${project}/todos/${todoId}/completion.json`, {});
  return { ok: true, already: false };
}

module.exports = { checkClose, closeWithGate, extractPdfAttachments, pdfIdentity, MIN_PDFS_PER_TASK, MAX_USES_PER_TASK, MAX_USES_PER_LIST };
