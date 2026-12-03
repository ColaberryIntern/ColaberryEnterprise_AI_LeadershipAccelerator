'use strict';
/**
 * The child process of libraryRollback.integration.test.ts (LB4.5, CC-20261201-hn2n; execution contract D9 and "Rollback"
 * under "How the difficult tests run"). The test copies this file into the folder where it extracted the BASE commit's
 * backend/src, and runs it with `node -r ts-node/register/transpile-only`, so every module below is the base commit's own.
 *
 * It runs the base commit's board startup and board routes on a database that already has the Library's tables and rows:
 *   1  startBoard() twice (the base's boot/boardBoot.ts, which knows nothing about the Library)
 *   2  boardRoutes mounted in Express on a local port, exactly as server.ts mounts it. server.ts itself is never loaded
 *      (it also starts scheduled jobs); the last check fails if it was.
 *   3  sign-in is required: /api/board/me and the queue answer 401 without a token
 *   4  a real sign-in (the code mail is replaced in memory, before the routes load, so no mail is sent), then /api/board/me
 *      knows the approver and the queue loads (200 with an items list)
 *   5  the Library's paths are not served by the base (404), so a rolled-back server never reads or writes Library rows
 *   6  every file this process loaded is from the extracted commit or node_modules (the one exception is this file)
 * Outbound calls: any http or https request to a host other than this machine is refused and counted; the count must be 0.
 *
 * Input (environment): ROLLBACK_SRC (the extracted backend/src), ROLLBACK_APPROVER (an email the test seeded as a board
 * approver), DATABASE_URL (the integration test database). Output: one JSON line on stdout starting with ROLLBACK_RESULT.
 * Exit 0 when every check passed, 1 otherwise. Never writes anything except what the base code itself writes at startup
 * and sign-in (its own board tables).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const SRC = path.resolve(process.env.ROLLBACK_SRC || '');
const APPROVER = String(process.env.ROLLBACK_APPROVER || '').toLowerCase();
const result = { checks: {}, outbound: 0, foreignFiles: [], serverTsLoaded: false, error: null };
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);

/** Refuse and count any request that leaves this machine. */
for (const mod of [http, https]) {
  for (const name of ['request', 'get']) {
    const original = mod[name];
    mod[name] = function guarded(...args) {
      const a = args[0];
      const host = typeof a === 'string' ? new URL(a).hostname : a instanceof URL ? a.hostname : String((a && (a.hostname || a.host)) || 'localhost');
      if (!LOCAL.has(host.replace(/:\d+$/, ''))) { result.outbound += 1; throw new Error('the rollback check refuses calls outside this machine'); }
      return original.apply(this, args);
    };
  }
}

/** One call to the local server: { status, body }. */
function call(port, method, p, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout: 30000,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { parsed = null; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function main() {
  if (!SRC || !fs.existsSync(path.join(SRC, 'boot', 'boardBoot.ts'))) throw new Error('ROLLBACK_SRC does not hold a backend/src with boot/boardBoot.ts');
  result.checks.baseHasNoLibrary = !fs.existsSync(path.join(SRC, 'services', 'library')) && !fs.existsSync(path.join(SRC, 'boot', 'libraryBoot.ts'));

  // The code mail, replaced before anything imports it: the routes call it through the module's exports.
  const codes = new Map();
  const mail = require(path.join(SRC, 'services', 'board', 'boardCodeEmail'));
  mail.sendBoardSignInCode = async (email, code) => { codes.set(String(email).trim().toLowerCase(), code); return true; };

  const { startBoard } = require(path.join(SRC, 'boot', 'boardBoot'));
  await startBoard();
  await startBoard();

  const express = require('express');
  const boardRoutes = require(path.join(SRC, 'routes', 'boardRoutes')).default;
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(boardRoutes);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const port = server.address().port;
  try {
    result.checks.meNeedsSignIn = (await call(port, 'GET', '/api/board/me')).status;
    result.checks.queueNeedsSignIn = (await call(port, 'GET', '/api/board/queue')).status;
    const state = require('crypto').randomBytes(16).toString('hex');
    result.checks.signInStart = (await call(port, 'POST', '/api/board/session/start', { body: { email: APPROVER, state } })).status;
    const code = codes.get(APPROVER);
    const verified = code ? await call(port, 'POST', '/api/board/session/verify', { body: { email: APPROVER, code, state } }) : { status: 0, body: null };
    result.checks.signInVerify = verified.status;
    const token = verified.body && verified.body.token;
    const me = token ? await call(port, 'GET', '/api/board/me', { token }) : { status: 0, body: null };
    result.checks.me = { status: me.status, known: !!(me.body && me.body.known) };
    const queue = token ? await call(port, 'GET', '/api/board/queue', { token }) : { status: 0, body: null };
    result.checks.queue = { status: queue.status, hasItems: !!(queue.body && Array.isArray(queue.body.items)) };
    const shares = token ? await call(port, 'GET', '/api/board/queue?shares=1', { token }) : { status: 0, body: null };
    result.checks.queueWithShares = { status: shares.status, library: shares.body && Array.isArray(shares.body.items) ? shares.body.items.filter((i) => i && i.kind === 'library').length : -1 };
    result.checks.libraryMe = token ? (await call(port, 'GET', '/api/board/library/me', { token })).status : 0;
    result.checks.libraryItems = token ? (await call(port, 'GET', '/api/board/library/items', { token })).status : 0;
  } finally {
    await new Promise((resolve) => server.close(resolve));
    const { sequelize } = require(path.join(SRC, 'config', 'database'));
    await sequelize.close().catch(() => undefined);
  }

  const self = path.resolve(__filename);
  const sep = path.sep;
  for (const f of Object.keys(require.cache)) {
    const p = path.resolve(f);
    if (p === self) continue;
    if (p.includes(`${sep}node_modules${sep}`)) continue;
    if (p.startsWith(SRC + sep)) continue;
    result.foreignFiles.push(p);
  }
  result.serverTsLoaded = Object.keys(require.cache).some((f) => /[\\/]server\.ts$/.test(f));
}

main().then(() => {
  process.stdout.write('ROLLBACK_RESULT ' + JSON.stringify(result) + '\n');
  process.exit(0);
}, (err) => {
  result.error = `${err && err.name}: ${String((err && err.message) || err).slice(0, 300)}`;
  process.stdout.write('ROLLBACK_RESULT ' + JSON.stringify(result) + '\n');
  process.exit(1);
});
