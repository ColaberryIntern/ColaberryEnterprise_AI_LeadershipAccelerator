#!/usr/bin/env node
/**
 * Basecamp close lint (BT1.2, Basecamp ticket standard, Ali 2026-12-04).
 *
 *     "You can't close tickets without 2 visual html's converted to pdf's."
 *
 * The rule lives in three layers: the Claude Code hook (~/.claude/hooks/bc-close-gate.js), CLAUDE.md and
 * directives/create-and-close-basecamp-tickets.md, and code. In code there is ONE place allowed to close a to-do:
 * backend/src/services/ops/basecampTickets.ts closeTicket(), which refuses unless two distinct PDFs are attached.
 * This lint fails CI when any other file calls the Basecamp completion endpoint, so a new direct close cannot ship.
 *
 * Existing direct closes are listed in ALLOW, each with the reason it is there. "OPEN DEFECT" entries are known
 * bypasses waiting on a fix (named in the BT PR for Ali); they are listed so the lint can be strict today without
 * pretending they are fine. A stale entry (the file no longer closes anything) is reported so the list shrinks.
 *
 * Matching: the endpoint path, plus the string-splitting forms used to step around the hook. Comment-only lines
 * are skipped (a comment that mentions the endpoint is not a call). __tests__ folders are skipped.
 *
 * Run: `node scripts/lint-bc-close.js` (lint) and `node scripts/lint-bc-close.js --self-test` (prove the matcher).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN = ['backend/src', 'scripts', '.claude/skills', 'frontend/src'];
const EXT = /\.(js|cjs|mjs|ts|tsx)$/;
const SKIP_DIR = new Set(['node_modules', '__tests__', 'dist', 'build', '.git']);

/** The only file whose job is to close a to-do. */
const GATE = 'backend/src/services/ops/basecampTickets.ts';

const ONE_OFF = 'one-off operational script that predates the ticket standard (2026-12-04); new scripts close via scripts/artifacts/closeTicket.js or closeout.js';
const ALLOW = {
  'scripts/artifacts/closeTicket.js': 'the audited Claude Code close path: refuses without two PDFs (bc-close rules)',
  'backend/src/services/ops/internRequestTickets.ts': 'Ali exemption 2026-12-02: closes an intern request when the intern marks it done in the app',
  'backend/src/services/inboxCase/caseActionExecutors.ts': 'OPEN DEFECT (BT PR): inbox case action closes a to-do without the two PDFs',
  'scripts/ops-engine/cb-system-handler.js': 'OPEN DEFECT (BT PR): CB system handler closes a to-do without the two PDFs',
  'backend/src/scripts/lib/aliTaskAgent/executor.js': 'OPEN DEFECT (BT PR): Ali task agent completeTodo, gated behind --allow-complete, no PDFs',
  '.claude/skills/bc-initiative/scripts/bootstrap.js': 'OPEN DEFECT (BT PR): bc-initiative bootstrap closes its seed to-do without PDFs',
  '.claude/skills/inbox-zero/scripts/bcComment.js': 'OPEN DEFECT (BT PR): inbox-zero closes the ticket it comments on without PDFs',
  'backend/src/scripts/approveHubspotReplacementSpec.js': ONE_OFF,
  'backend/src/scripts/backfillCbMissedMentions.js': ONE_OFF,
  'backend/src/scripts/buildAliPersonalSalesRepLists.js': ONE_OFF,
  'backend/src/scripts/closeBeaconInvestigation.js': ONE_OFF,
  'backend/src/scripts/closeEngineCronInstall.js': ONE_OFF,
  'backend/src/scripts/closeInboxManagerPlan.js': ONE_OFF,
  'backend/src/scripts/closeLaunchForgeReview.js': ONE_OFF,
  'backend/src/scripts/closeNotificationPlanTodo.js': ONE_OFF,
  'backend/src/scripts/closeProcareAccessBlocker.js': ONE_OFF,
  'backend/src/scripts/closeReportsBuildTracker.js': ONE_OFF,
  'backend/src/scripts/completeAnthropicProdDeployTodo.js': ONE_OFF,
  'backend/src/scripts/postPortalLoginKitToBasecamp.js': ONE_OFF,
  'backend/src/scripts/reinstateAkiwam.js': ONE_OFF,
  'backend/src/scripts/sendRamExpenseAuditEmail.js': ONE_OFF,
};

const PATTERNS = [
  /completion\.json/, // the endpoint itself, with or without a leading slash
  /['"`]completion['"`]\s*,\s*['"`]json['"`]/, // ['completion', 'json'].join('.')
  /\/completion\.['"`]\s*\+\s*['"`]json/, // '/completion.' + 'json'
  /complet['"`]\s*\+\s*['"`]ion\.json/, // 'complet' + 'ion.json'
  /['"`]\/?completion['"`]\s*\+\s*['"`]\.json/, // 'completion' + '.json'
  /completion\.js['"`]\s*\+\s*['"`]on/, // 'completion.js' + 'on'
  /completion\\\.js\[o\]n/, // a regex literal built to dodge the hook, used as a URL
];

// A comment-only line. A line that opens with /* ... */ and then has code is NOT skipped.
const isComment = (line) => /^\s*(\/\/|\*(?!\/))/.test(line) || (/^\s*\/\*/.test(line) && !/\*\/\s*\S/.test(line));

/** Every line in `src` that calls the completion endpoint: [{ line, text }]. Pure. */
function findCloses(src) {
  const out = [];
  src.split(/\r?\n/).forEach((text, i) => {
    if (isComment(text)) return;
    if (PATTERNS.some((p) => p.test(text))) out.push({ line: i + 1, text: text.trim().slice(0, 160) });
  });
  return out;
}

function walk(dir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return acc; // a root missing on this branch is not a failure
    throw e;
  }
  for (const e of entries) {
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(path.join(dir, e.name), acc); }
    else if (EXT.test(e.name)) acc.push(path.join(dir, e.name));
  }
  return acc;
}

/** Lint a { relPath: source } map. Returns { findings, stale, scanned }. Pure. */
function lint(files, allow = ALLOW) {
  const findings = [];
  const closing = new Set();
  for (const [rel, src] of Object.entries(files)) {
    if (rel === GATE || rel === 'scripts/lint-bc-close.js') continue;
    const hits = findCloses(src);
    if (!hits.length) continue;
    closing.add(rel);
    if (!allow[rel]) for (const h of hits) findings.push({ file: rel, ...h });
  }
  const stale = Object.keys(allow).filter((f) => f in files && !closing.has(f));
  return { findings, stale, scanned: Object.keys(files).length };
}

function readTree() {
  const files = {};
  for (const root of SCAN) {
    for (const abs of walk(path.join(ROOT, root), [])) {
      files[path.relative(ROOT, abs).split(path.sep).join('/')] = fs.readFileSync(abs, 'utf8');
    }
  }
  return files;
}

function selfTest() {
  const ep = ['completion', 'json'].join('.');
  const cases = [
    ['direct POST', `await bcPost(\`/buckets/1/todos/2/${ep}\`, {});`, 1],
    ['PUT form', `bcPut('/buckets/' + b + '/todos/' + t + '/${ep}')`, 1],
    ['split string', "const p = '/todos/' + id + '/' + 'completion' + '.json';", 1],
    ['split js+on', "const p = `/todos/${id}/completion.js` + 'on';", 1],
    ['comment only', `  // POST .../${ep} closes it`, 0],
    ['jsdoc line', `   * Completion is POST .../${ep} with an empty body`, 0],
    ['unrelated', "await bcPost('/buckets/1/recordings/2/comments.json', {});", 0],
    ['no leading slash', `const u = base + '${ep}';`, 1],
    ['array join', "const e = ['completion', 'json'].join('.');", 1],
    ['dot split', "const p = '/todos/' + id + '/completion.' + 'json';", 1],
    ['word split', "const p = '/todos/' + id + '/complet' + 'ion.json';", 1],
    ['code after a block comment', `/* close it */ await bcPost(\`/t/2/${ep}\`, {});`, 1],
    ['block comment only', `/* POST .../${ep} */`, 0],
    ['openai completions', "await fetch('https://api.openai.com/v1/chat/completions', opts);", 0],
  ];
  let bad = 0;
  for (const [name, src, want] of cases) {
    const got = findCloses(src).length;
    if (got !== want) { bad++; console.error(`[bc-close-lint self-test] FAIL ${name}: want ${want}, got ${got}`); }
  }
  const r = lint({ 'backend/src/new.ts': `x\nawait bcPost(\`/t/${ep}\`)`, [GATE]: `bcPost(\`/t/${ep}\`)`, 'a.js': `bcPost(\`/t/${ep}\`)` }, { 'a.js': 'ok', 'gone.js': 'x' });
  if (r.findings.length !== 1 || r.findings[0].file !== 'backend/src/new.ts' || r.findings[0].line !== 2) { bad++; console.error('[bc-close-lint self-test] FAIL lint(): planted close not reported at new.ts:2', r.findings); }
  const s = lint({ 'b.js': 'nothing here' }, { 'b.js': 'x' });
  if (s.stale.join() !== 'b.js') { bad++; console.error('[bc-close-lint self-test] FAIL stale entry not reported'); }
  if (bad) process.exit(1);
  console.log(`[bc-close-lint self-test] ${cases.length + 2} cases pass`);
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const files = readTree();
  const { findings, stale, scanned } = lint(files);
  if (scanned < 100) {
    console.error(`[bc-close-lint] scanned only ${scanned} files; refusing to report a pass over a tree it did not read`);
    process.exit(1);
  }
  for (const f of stale) console.warn(`[bc-close-lint] stale allowlist entry (no close found, remove it): ${f}`);
  if (findings.length) {
    console.error('[bc-close-lint] Basecamp to-dos may only be closed through basecampTickets.closeTicket (two PDFs first).');
    console.error('  See directives/create-and-close-basecamp-tickets.md. Direct closes found:');
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.text}`);
    process.exit(1);
  }
  console.log(`[bc-close-lint] ok: ${scanned} files scanned, ${Object.keys(ALLOW).length} allowlisted, 0 new direct closes`);
}

if (require.main === module) main();
module.exports = { findCloses, lint, ALLOW, GATE };
