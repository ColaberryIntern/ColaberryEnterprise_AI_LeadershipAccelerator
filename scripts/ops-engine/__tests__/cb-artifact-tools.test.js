'use strict';
// PF3.2: CB System's upload step. Doubled extensions, the spent-sgid glyph, and duplicate posts.
// Run: node --test scripts/ops-engine/__tests__/cb-artifact-tools.test.js
// Nothing reaches Basecamp: global fetch and the bcGet/bcPost pair are fakes.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { uploadAndAttachWithAuth, baseNameFor, normalizeFilename } = require('../cb-artifact-tools');
const fs = require('fs');
const path = require('path');
const { attachmentRendering } = require('../../artifacts/attachArtifactToTicket');

const realFetch = global.fetch;
let calls;
let sgidSeq;

function fakeFetch({ vaultFails = false, vaultStatus = 200 } = {}) {
  return async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body });
    const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
    if (String(url).includes('/attachments.json')) return json({ attachable_sgid: `sgid-${++sgidSeq}` });
    if (vaultFails) throw Object.assign(new Error('vault down'), { name: 'TimeoutError' });
    if (vaultStatus !== 200) return { ok: false, status: vaultStatus, json: async () => ({ error: 'slow down' }), text: async () => 'slow down' };
    if (/\/projects\/\d+\.json$/.test(url)) return json({ dock: [{ name: 'vault', id: 500 }] });
    if (/\/vaults\/500\/vaults\.json$/.test(url)) return json([{ title: 'CB Artifacts', id: 600 }]);
    if (/\/vaults\/600\/uploads\.json$/.test(url)) return json({ app_url: 'https://app.basecamp.com/x/uploads/1' });
    throw new Error(`unexpected fetch ${url}`);
  };
}

function fakeBc({ existing = [], readBack = '<figure><img previewable="true"></figure>' } = {}) {
  const posts = [];
  return {
    posts,
    bcGet: async (p) => {
      if (/\/recordings\/9\/comments\.json$/.test(p)) return existing;
      if (/\/comments\/77\.json$/.test(p)) return { id: 77, content: readBack };
      throw new Error(`unexpected GET ${p}`);
    },
    // The dispatcher passes its paginated getter; the default fake has a single page.
    bcGetAll: async (p) => { if (/\/recordings\/9\/comments\.json$/.test(p)) return existing; throw new Error(`unexpected GET-ALL ${p}`); },
    bcPost: async (p, body) => { posts.push({ p, body }); return { id: 77, app_url: 'https://app.basecamp.com/x/comments/77' }; },
  };
}

const run = (bc, filename) => uploadAndAttachWithAuth({ ...bc, bucketId: 1, recId: 9, buf: Buffer.from('x'), filename, caption: 'c', auth: 'Bearer t' });
const vaultBaseName = () => JSON.parse(calls.find((c) => c.url.endsWith('/uploads.json')).body).base_name;

beforeEach(() => { calls = []; sgidSeq = 0; global.fetch = fakeFetch(); });
afterEach(() => { global.fetch = realFetch; });

test('boundary: names normalize to exactly one lowercase extension', () => {
  assert.strictEqual(normalizeFilename('report.pdf', 'pdf'), 'report.pdf');
  assert.strictEqual(normalizeFilename('report', 'pdf'), 'report.pdf');
  assert.strictEqual(normalizeFilename('report.pdf.pdf', 'pdf'), 'report.pdf');
  assert.strictEqual(normalizeFilename('Report.PDF', 'pdf'), 'Report.pdf');
  assert.strictEqual(normalizeFilename('sheet.xlsx.xlsx', 'xlsx'), 'sheet.xlsx');
  assert.strictEqual(baseNameFor('q3.final.pdf', 'pdf'), 'q3.final');
});

test('happy: the Docs & Files copy is filed WITHOUT its extension, so Basecamp stores report.pdf, not report.pdf.pdf', async () => {
  const r = await run(fakeBc(), 'report.pdf');
  assert.strictEqual(vaultBaseName(), 'report');
  assert.strictEqual(r.filename, 'report.pdf');
  assert.strictEqual(r.reused, false);
});

test('an .xlsx gains no second extension either, and an uppercase .PDF is repaired', async () => {
  await run(fakeBc(), 'sheet.xlsx');
  assert.strictEqual(vaultBaseName(), 'sheet');
  calls = [];
  const r = await run(fakeBc(), 'Summary.PDF.pdf');
  assert.strictEqual(vaultBaseName(), 'Summary');
  assert.strictEqual(r.filename, 'Summary.pdf');
});

test('the vault and the comment each get their OWN sgid (an sgid is spent once)', async () => {
  const bc = fakeBc();
  const r = await run(bc, 'report.pdf');
  const vaultSgid = JSON.parse(calls.find((c) => c.url.endsWith('/uploads.json')).body).attachable_sgid;
  assert.strictEqual(calls.filter((c) => c.url.includes('/attachments.json')).length, 2);
  assert.notStrictEqual(vaultSgid, r.sgid);
  assert.ok(bc.posts[0].body.content.includes(`sgid="${r.sgid}"`));
  assert.ok(!bc.posts[0].body.content.includes(`sgid="${vaultSgid}"`));
});

test('failure: a comment that reads back as a broken-attachment glyph is refused, not reported as attached', async () => {
  const bc = fakeBc({ readBack: '<div>\u2612 report.pdf</div>' });
  await assert.rejects(run(bc, 'report.pdf'), /broken attachment/);
});

test('idempotency: posting the same file twice on one thread attaches it once', async () => {
  const bc = fakeBc({ existing: [{ id: 55, app_url: 'u55', content: '<bc-attachment sgid="old" filename="report.pdf"></bc-attachment>' }] });
  const r = await run(bc, 'report.pdf.pdf');
  assert.deepStrictEqual(bc.posts, []);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(r.reused, true);
  assert.strictEqual(r.commentId, 55);
});

test('a BROKEN earlier copy of the same file does not count as already attached', async () => {
  const bc = fakeBc({ existing: [{ id: 55, content: '<bc-attachment filename="report.pdf"></bc-attachment>\u2612' }] });
  const r = await run(bc, 'report.pdf');
  assert.strictEqual(r.reused, false);
  assert.strictEqual(bc.posts.length, 1);
});

test('a vault failure is logged and the comment still posts', async () => {
  global.fetch = fakeFetch({ vaultFails: true });
  const warned = [];
  const realWarn = console.warn;
  console.warn = (m) => warned.push(m);
  try {
    const bc = fakeBc();
    const r = await run(bc, 'report.pdf');
    assert.strictEqual(r.vaultUrl, null);
    assert.strictEqual(bc.posts.length, 1);
    assert.match(warned[0], /"error_class":"TimeoutError"/);
  } finally { console.warn = realWarn; }
});

test('the shared read-back check: preview, glyph, and an attachment that never previews', () => {
  assert.deepStrictEqual(attachmentRendering('<figure><img previewable="true"></figure>'), { rendered: true, broken: false });
  assert.deepStrictEqual(attachmentRendering('<div>\u2612</div>'), { rendered: false, broken: true });
  assert.deepStrictEqual(attachmentRendering('<figure><a href="x.xlsx">x.xlsx</a></figure>'), { rendered: false, broken: false });
  assert.deepStrictEqual(attachmentRendering(undefined), { rendered: false, broken: false });
});

// --- PF3.2 attempt 2: gaps the grader and the BREAK pass found ----------------------------
const ATTACHED = (name) => ({ id: 41, app_url: 'https://app.basecamp.com/x/comments/41', content: `<bc-attachment filename="${name}" previewable="true"><figure></figure></bc-attachment>` });

test('an uppercase .PDF arriving on the upload path is filed as .pdf (not .PDF.pdf)', async () => {
  const r = await run(fakeBc(), 'Report.PDF');
  assert.strictEqual(r.filename, 'Report.pdf');
  assert.strictEqual(vaultBaseName(), 'Report');
  assert.ok(calls.some((c) => c.url.includes('/attachments.json?name=Report.pdf')));
});

test('idempotency on a long thread: a copy on page two of the comments is found, so nothing is posted', async () => {
  const pageOne = Array.from({ length: 15 }, (_, i) => ({ id: i + 1, content: '<div>older comment</div>' }));
  const all = [...pageOne, ...Array.from({ length: 5 }, (_, i) => ({ id: 20 + i, content: '<div>newer</div>' })), ATTACHED('report.pdf')];
  const bc = fakeBc({ existing: pageOne });
  bc.bcGetAll = async (path) => { assert.match(path, /\/recordings\/9\/comments\.json$/); return all; };
  const r = await run(bc, 'report.pdf');
  assert.strictEqual(r.reused, true);
  assert.strictEqual(r.commentId, 41);
  assert.strictEqual(bc.posts.length, 0);
  assert.strictEqual(calls.length, 0);
});

test('BREAK: a 429 from Docs & Files is logged as RateLimitError and the comment still posts', async () => {
  global.fetch = fakeFetch({ vaultStatus: 429 });
  const warns = [];
  const origWarn = console.warn;
  console.warn = (m) => warns.push(String(m));
  try {
    const bc = fakeBc();
    const r = await run(bc, 'report.pdf');
    assert.strictEqual(r.vaultUrl, null);
    assert.strictEqual(bc.posts.length, 1);
  } finally { console.warn = origWarn; }
  const logged = warns.map((w) => { try { return JSON.parse(w); } catch (_e) { return null; } }).filter(Boolean);
  assert.ok(logged.some((l) => l.event === 'vault_upload_failed' && l.error_class === 'RateLimitError'), warns.join('\n'));
});

test('BREAK: a 429 on the comment upload itself throws a RateLimitError (never a silent success)', async () => {
  global.fetch = async (url) => (String(url).includes('/attachments.json') ? { ok: false, status: 429, json: async () => ({}), text: async () => '' } : fakeFetch()(url));
  await assert.rejects(run(fakeBc(), 'report.pdf'), (e) => e.name === 'RateLimitError');
});

test('attachArtifactToTicket.js stays self-contained: closeout.js copies it ALONE into the container', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../artifacts/attachArtifactToTicket.js'), 'utf8');
  const local = [...src.matchAll(/require\(([^)]*)\)/g)].map((m) => m[1]).filter((r) => /['"`]\.{1,2}\/|__dirname/.test(r));
  assert.deepStrictEqual(local, [], 'a relative require breaks the /tmp copy: ' + local.join(', '));
});

test('a preview counts only when Basecamp expanded it into a <figure> (previewable alone is not enough)', () => {
  assert.deepStrictEqual(attachmentRendering('<bc-attachment previewable="true"></bc-attachment>'), { rendered: false, broken: false });
  assert.deepStrictEqual(attachmentRendering('<figure><img previewable="true"></figure>'), { rendered: true, broken: false });
});

// --- PF3.3 BREAK pass --------------------------------------------------------------------
test('BREAK: the same file posted twice in the same second attaches once (tool calls run in sequence)', async () => {
  const thread = [];
  const bc = fakeBc();
  bc.bcGetAll = async () => thread;
  bc.bcPost = async (p, body) => { bc.posts.push({ p, body }); const c = { id: 77, app_url: 'https://app.basecamp.com/x/comments/77', content: body.content.replace('<bc-attachment ', '<bc-attachment filename="report.pdf" previewable="true" ') + '<figure></figure>' }; thread.push(c); return c; };
  const first = await run(bc, 'report.pdf');
  const second = await run(bc, 'report.pdf');
  assert.strictEqual(first.reused, false);
  assert.strictEqual(second.reused, true);
  assert.strictEqual(bc.posts.length, 1);
});

test('BREAK: a dropped socket on the comment upload throws, and nothing is posted', async () => {
  global.fetch = async (url) => { if (String(url).includes('/attachments.json')) throw new TypeError('fetch failed'); return fakeFetch()(url); };
  const bc = fakeBc();
  await assert.rejects(run(bc, 'report.pdf'), /fetch failed/);
  assert.strictEqual(bc.posts.length, 0);
});

test('BREAK: a dropped socket on Docs & Files is logged as UpstreamUnavailable and the comment still posts', async () => {
  let n = 0;
  global.fetch = async (url, opts) => { if (/\/projects\/\d+\.json$/.test(url) && n++ === 0) throw new TypeError('fetch failed'); return fakeFetch()(url, opts); };
  const warns = [];
  const origWarn = console.warn;
  console.warn = (m) => warns.push(String(m));
  let r;
  const bc = fakeBc();
  try { r = await run(bc, 'report.pdf'); } finally { console.warn = origWarn; }
  assert.strictEqual(r.vaultUrl, null);
  assert.strictEqual(bc.posts.length, 1);
  assert.ok(warns.some((w) => w.includes('"error_class":"UpstreamUnavailable"')), warns.join('\n'));
});
