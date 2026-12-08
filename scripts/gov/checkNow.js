#!/usr/bin/env node
// checkNow.js - "Run the check now" right after the day's ZIPs are uploaded (GV1.1, Gov Contracts process Release 1).
// Session CC-20261205-sch1. Ali, 2026-12-08: "in the after zip loaded review process we could run the check then through
// the same tab and go ahead and identify which should be recommended for submission".
//
//   node scripts/gov/checkNow.js <run.json|matched.json> <adminTokenFile> [--go] [--wait <minutes>] [--out <file.html>]
//
// Dry run by default: prints the bids it found and the calls it would make. --go starts the check for those bids
// (POST /api/admin/factory/qualification-check-now), then polls the status every 20 s for up to --wait minutes (default 15,
// capped at 30), writes the Recommended / Maybe / Pass page and opens it. Re-running is safe: a finished check is never
// re-run, a running one is not started twice (the server's claim is atomic).
// Failure: each call has a 30 s timeout and one retry; a bid the server could not read shows as "Still checking"; a 401
// says the admin token expired (it lasts about 4 hours). The overnight catch-up stays the backup for anything unfinished.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Page = require('./checkNowPage');

const API = process.env.GOV_API_BASE || 'https://enterprise.colaberry.ai';
const URL_PATH = '/api/admin/factory/qualification-check-now';
const POLL_MS = 20_000;

function log(event, context, level = 'info') {
  process.stderr.write(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-check-now', event, context }) + '\n');
}

async function call(method, url, token, body) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const r = await fetch(url, { method, signal: AbortSignal.timeout(30_000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error('the admin token was refused (' + r.status + '); get a fresh one'), { fatal: true });
      if (r.status >= 500 && attempt === 1) { log('gov_check_now_retry', { status: r.status }, 'warn'); continue; }
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error((json && json.error) || 'HTTP ' + r.status), { fatal: true });
      return json;
    } catch (err) {
      if (err.fatal || attempt === 2) throw err;
      log('gov_check_now_retry', { message: String(err.message).slice(0, 200) }, 'warn');
    }
  }
  throw new Error('unreachable');
}

function openFile(file) {
  const p = process.platform === 'win32' ? spawn('cmd', ['/c', 'start', '', file], { detached: true, stdio: 'ignore' })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [file], { detached: true, stdio: 'ignore' });
  p.on('error', () => log('gov_check_now_open_failed', { file }, 'warn'));
  p.unref();
}

async function main(argv) {
  const [input, tokenFile] = argv.filter((a) => !a.startsWith('--') && !/^\d+$/.test(a) && !/\.html?$/i.test(a));
  const opt = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  if (!input || !tokenFile) { console.error('usage: checkNow.js <run.json|matched.json> <adminTokenFile> [--go] [--wait <minutes>] [--out <file.html>]'); return 2; }
  const keys = Page.keysFrom(fs.readFileSync(input, 'utf8'));
  if (!keys.length) { console.error('no gws:<uuid> bid keys found in ' + input); return 2; }
  const waitMin = Math.min(Math.max(Number(opt('--wait') || 15), 0), 30);
  const out = opt('--out') || path.join(path.dirname(input), 'check-' + new Date().toISOString().slice(0, 10) + '.html');
  console.log(keys.length + ' bids: ' + keys.join(', '));
  if (!argv.includes('--go')) { console.log('[dry] POST ' + URL_PATH + ' then GET every 20 s for up to ' + waitMin + ' min, page -> ' + out); return 0; }

  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const started = await call('POST', API + URL_PATH, token, { keys });
  const tally = {};
  for (const r of started.results || []) tally[r.state] = (tally[r.state] || 0) + 1;
  console.log('started: ' + JSON.stringify(tally));

  const deadline = Date.now() + waitMin * 60_000;
  let results = [];
  for (;;) {
    results = (await call('GET', API + URL_PATH + '?keys=' + encodeURIComponent(keys.join(',')), token)).results || [];
    if (Page.allSettled(results) || Date.now() + POLL_MS > deadline) break;
    console.log('still checking: ' + results.filter((r) => r.band === 'checking').length + ' of ' + results.length);
    await new Promise((res) => setTimeout(res, POLL_MS));
  }
  fs.writeFileSync(out, Page.renderPage(results, { when: new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' }) + ' CT',
    base: API, starts: started.results || [] }));
  const count = (b) => results.filter((r) => r.band === b).length;
  console.log(`Recommended ${count('recommended')} · Maybe ${count('maybe')} · Pass ${count('pass')} · Checking ${count('checking')} · No ZIP ${count('no_zip')}`);
  console.log('page: ' + out);
  openFile(out);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; })
    .catch((err) => { log('gov_check_now_failed', { message: String(err.message).slice(0, 300) }, 'error'); console.error('check now failed: ' + err.message); process.exitCode = 1; });
}
module.exports = { main };
