/**
 * admissionsOps.e2e.js: the Admissions & Ops workspace end to end in a real browser (AO9.3).
 *
 *   1. Every one of the 16 routes renders inside the layout, with the section bar, no console errors, and no sideways
 *      scrolling at 390 px; every screen is reachable from a link the pages render (section bar and cross-links).
 *   2. A scoped identity without the section sees no Admissions & Ops link and gets 403 from its API.
 *   3. Today's items each carry their sources and the time they were pulled.
 *   4. An agent's level-5 intent becomes an Approvals item (202) and never executes; the agent cannot decide it, a
 *      person without leadership cannot decide it, the owner approves it in the browser, and nothing is sent.
 *   5. Guide: with the owner in Guide mode, an agent navigate moves the open screen; Stop drops to Answer, and the
 *      next agent navigate is refused and moves nothing.
 *
 * DEV_ONLY identities: tokens signed with the LOCAL backend's JWT_SECRET for made-up example.invalid people. The
 * Today data is the built-in sample (no system is connected on this stack). LOCAL STACK ONLY (README.md): the script
 * refuses (exit 2) any URL or database that is not localhost. Nothing is sent: the stack has no Mandrill, Gmail, GHL
 * or model credentials, and the run fails if any outbound table gains a row.
 * Exit 0 = every check passed · 1 = a check failed · 2 = refused or could not set up.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { assertLocalOnly, checkLocalUrl } = require('../lib/localOnly');

const refuse = (reason) => { console.error(JSON.stringify({ event: 'admissions_ops_e2e_refused', outcome: 'failure', error_class: 'ValidationError', reason })); process.exit(2); };
const { base, api } = assertLocalOnly({ base: process.env.BASE_URL || 'http://localhost:3190', api: process.env.API_URL || 'http://127.0.0.1:3191' });
const dbUrl = process.env.DATABASE_URL || '';
let dbHost = '';
try { const u = new URL(dbUrl); dbHost = `http://${u.hostname}:${u.port || 5432}`; } catch { dbHost = ''; }
// A ?host= or ?hostaddr= parameter overrides the URL host in libpq-style clients, so it is refused outright.
if (!checkLocalUrl(dbHost).ok || /prod/i.test(dbUrl) || /[?&]host(addr)?=/i.test(dbUrl)) refuse('DATABASE_URL must be a local, non-production database');
if (!process.env.JWT_SECRET) refuse("JWT_SECRET (the local backend's) is required");

const { chromium } = require(process.env.PW_PATH || 'playwright');
const { Client } = require('pg');
const jwt = require('jsonwebtoken');
let safeScreenshot = null;
try { ({ safeScreenshot } = require('../../../scripts/captureHelpers')); } catch { safeScreenshot = null; }

const RUN = crypto.randomBytes(3).toString('hex');
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), `admissionsOps-e2e-${RUN}`);
const OPS = '/admin/admissions-ops';
const P = `${api}/api/admin/admissions-ops`;
const SAMPLE_REF = 'sample-renee-okafor';
// The 16 screens, read from the one module that defines them, so this list cannot drift from the app.
const SCREENS = [...fs.readFileSync(path.join(__dirname, '..', '..', '..', 'frontend', 'src', 'pages', 'admin', 'admissionsOps', 'screens.ts'), 'utf8')
  .matchAll(/id: '([a-zA-Z0-9]+)', path: '([^']*)'/g)].map((m) => ({ id: m[1], path: m[2] }));
const urlOf = (s) => `${OPS}${s.path ? `/${s.path.replace(':ref', SAMPLE_REF)}` : ''}`;
// Outbound tables: any new row during the run means something was sent or queued to send.
const OUTBOUND = ['email_send_ledger', 'scheduled_emails', 'comms_hub_messages', 'maya_outbound_approvals', 'weekly_live_recap_sends', 'workforce_messages'];

const sign = (who) => jwt.sign({ sub: crypto.randomUUID(), role: 'admin', ...who }, process.env.JWT_SECRET, { expiresIn: '1h' });
// Each identity's sub is an enrollment seedStack.js made, as a real staff token's sub is (the shell's presence ping needs it).
const { OWNER_ENROLLMENT_ID, STAFF_ENROLLMENT_ID, NO_SECTION_ENROLLMENT_ID } = require('./seedStack');
const OWNER = { sub: OWNER_ENROLLMENT_ID, email: `owner-${RUN}@example.invalid`, mgmt_role: 'owner' };
const STAFF = { sub: STAFF_ENROLLMENT_ID, email: `staff-${RUN}@example.invalid`, mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'] };
const NO_SECTION = { sub: NO_SECTION_ENROLLMENT_ID, email: `support-${RUN}@example.invalid`, mgmt_role: 'support' };
const tok = { owner: sign(OWNER), staff: sign(STAFF), none: sign(NO_SECTION) };
const AGENT = { 'X-Ops-Actor': 'agent', 'X-Ops-Agent-Id': 'aura-e2e', 'X-Ops-Agent-Version': '0.0.1' };

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
async function call(method, url, token, body, headers = {}) {
  const r = await fetch(url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
  let json = null; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}
const intent = (token, b, headers) => call('POST', `${P}/agent/intents`, token, { request_id: `e2e-${RUN}-${crypto.randomBytes(4).toString('hex')}`, params: {}, ...b }, headers);

async function counts(db) {
  const out = {};
  // A missing table is not skipped: it is recorded so the 'nothing was sent' check fails rather than passing unchecked.
  for (const t of OUTBOUND) { try { out[t] = Number((await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n); } catch (e) { out[t] = `missing (${e.code || e.message})`; } }
  return out;
}

async function newPage(browser, token, width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript((t) => { localStorage.setItem('admin_token', t); }, token);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e.message).slice(0, 200)}`));
  // A failed load prints only "Failed to load resource" to the console; keep the URL so a failure says whose call it was.
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  return { ctx, page, errors };
}
const bar = 'nav[aria-label="Admissions and Ops sections"]';
async function open(page, url) {
  await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(bar, { timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
}
async function shot(page, name) {
  if (!safeScreenshot) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  try { await safeScreenshot(page, path.join(SHOTS, `${name}.png`)); } catch (e) { console.log(`note  screenshot ${name} skipped (${e.message.slice(0, 80)})`); }
}

async function main() {
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const before = await counts(db);
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge', headless: process.env.HEADED !== '1' });
  const approvalIds = [];
  try {
    check('the stack reads 16 screens from screens.ts', SCREENS.length === 16, `${SCREENS.length}`);

    // 1. Routes, reachability, console errors, 390 px.
    const reached = new Set();
    const consoleErrors = [];
    const sideways = [];
    for (const s of SCREENS) {
      const { ctx, page, errors } = await newPage(browser, tok.owner);
      try {
        await open(page, urlOf(s));
        const notFound = await page.$('[data-testid="ops-not-found"]');
        const placeholder = await page.$(`[data-testid="ops-placeholder-${s.id}"]`);
        check(`route ${s.id} renders inside the layout, not a placeholder`, !notFound && !placeholder);
        for (const href of await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')))) {
          const hit = SCREENS.find((x) => {
            const want = urlOf(x).replace(SAMPLE_REF, '[^/?#]+');
            return new RegExp(`^${want}(?:[?#].*)?$`).test(href || '');
          });
          if (hit) reached.add(hit.id);
        }
        await shot(page, `1280-${s.id}`);
        consoleErrors.push(...errors.map((e) => `${s.id}: ${e}`));
      } finally { await ctx.close(); }
      const narrow = await newPage(browser, tok.owner, 390);
      try {
        await open(narrow.page, urlOf(s));
        const w = await narrow.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
        if (w.scroll > w.inner + 1) sideways.push(`${s.id} ${w.scroll}px`);
        await shot(narrow.page, `390-${s.id}`);
        consoleErrors.push(...narrow.errors.map((e) => `${s.id}@390: ${e}`));
      } finally { await narrow.ctx.close(); }
    }
    const missing = SCREENS.map((s) => s.id).filter((id) => !reached.has(id));
    check('every screen is reachable from a rendered link', missing.length === 0, missing.length ? `not reached: ${missing.join(', ')}` : '16 of 16');
    check('no sideways scrolling at 390 px on any screen', sideways.length === 0, sideways.join('; '));

    // 2. Scoped identity.
    {
      const r = await call('GET', `${P}/today`, tok.none);
      check('a person without the section gets 403 from the API', r.status === 403, `${r.status}`);
      check('no token gets 401', (await call('GET', `${P}/today`, null)).status === 401);
      const { ctx, page, errors } = await newPage(browser, tok.none);
      try {
        await page.goto(`${base}/admin/dashboard`, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
        const links = await page.$$eval(`a[href^="${OPS}"]`, (as) => as.length);
        check('a person without the section sees no Admissions & Ops link', links === 0, `${links} links`);
        await page.goto(`${base}${OPS}`, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
        const queue = await page.$('[data-testid="today-queue"]');
        check('opening the URL directly shows no Today data', !queue);
        // 401 and 403 on a denied page are the expected outcome; anything else (a 500, a page error) is a failure.
        const unexpected = errors.filter((e) => !/^Failed to load resource: the server responded with a status of 40[13]/.test(e) && !/^http 40[13] /.test(e));
        check('the denied page shows no unexpected errors', unexpected.length === 0, unexpected.slice(0, 3).join(' | '));
      } finally { await ctx.close(); }
    }

    // 3. Today carries sources and times.
    {
      const r = await call('GET', `${P}/today`, tok.owner);
      const q = r.body?.queue ?? [];
      check('Today API: every item names the systems it checked and when it was pulled', q.length > 0 && q.every((i) => i.systems_checked?.length && !Number.isNaN(Date.parse(i.pulled_at))), `${q.length} items`);
      const { ctx, page, errors } = await newPage(browser, tok.owner);
      try {
        await open(page, OPS);
        await page.waitForSelector('[data-testid="today-queue"]', { timeout: 20_000 });
        const rows = await page.$$eval('[data-testid^="today-item-"]', (els) => els.map((el) => {
          const src = el.querySelector('[data-testid^="today-source-"]');
          return src ? src.textContent || '' : '';
        }));
        const timed = rows.filter((t) => t && /\d{1,2}:\d{2}|today|yesterday|ago|AM|PM/i.test(t));
        check('Today screen: every item shows its sources with a time', rows.length > 0 && timed.length === rows.length, `${timed.length} of ${rows.length}`);
        check('Today screen says it is the sample', !!(await page.$('[data-testid="today-sample"]')));
        consoleErrors.push(...errors.map((e) => `today: ${e}`));
      } finally { await ctx.close(); }
    }

    // 4. Level 5 never executes; a person approves; nothing is sent.
    {
      const r = await intent(tok.owner, { type: 'invoke', screen: 'payments', action: 'payments.requestRefund', params: { ref: SAMPLE_REF, reason: `[e2e ${RUN}] refund request` } }, AGENT);
      const id = r.body?.approval_id;
      if (id) approvalIds.push(id);
      check('an agent level-5 intent answers 202 and becomes an Approvals item', r.status === 202 && r.body?.outcome === 'sent_to_approval' && !!id, `${r.status} ${r.body?.outcome} ${r.body?.reason}`);
      if (!id) throw new Error('no approval id came back; the rest of scenario 4 cannot run');
      const agentDecide = await call('POST', `${P}/approvals/${id}/decide`, tok.owner, { decision: 'approve' }, AGENT);
      check('the agent cannot decide it (403)', agentDecide.status === 403, `${agentDecide.status}`);
      const staffDecide = await call('POST', `${P}/approvals/${id}/decide`, tok.staff, { decision: 'approve' });
      check('a person without leadership cannot decide a level-5 item (403)', staffDecide.status === 403, `${staffDecide.status}`);
      const { ctx, page, errors } = await newPage(browser, tok.owner);
      try {
        await open(page, `${OPS}/approvals`);
        await page.waitForSelector(`[data-testid="approval-${id}"]`, { timeout: 20_000 });
        check('the item shows in Approvals at level 5', (await page.getAttribute(`[data-testid="approval-${id}"]`, 'data-level')) === '5');
        await page.click(`[data-testid="approve-${id}"]`);
        // The decided item leaves the open tab; the screen confirms in its status line, and the server says who decided.
        const said = await page.waitForFunction(() => /Approved. Nothing was sent./.test(document.querySelector('[data-testid="approvals-message"]')?.textContent || ''), null, { timeout: 20_000 }).then(() => true).catch(() => false);
        const row = (await db.query('SELECT status, decided_by FROM admissions_ops_approvals WHERE id = $1', [id])).rows[0] || {};
        check('the owner approves it in the browser, and the screen says nothing was sent', said && row.status === 'approved' && row.decided_by === OWNER.email, `${row.status} by ${row.decided_by}`);
        await shot(page, 'approvals-decided');
        consoleErrors.push(...errors.map((e) => `approvals: ${e}`));
      } finally { await ctx.close(); }
      const rows = (await db.query(`SELECT outcome, actor_kind, level FROM admissions_ops_agent_log WHERE action = 'payments.requestRefund' AND params->>'reason' = $1`, [`[e2e ${RUN}] refund request`])).rows;
      check('the audit log holds the agent request and no executed refund', rows.length > 0 && rows.some((x) => x.actor_kind === 'agent' && x.outcome === 'sent_to_approval') && !rows.some((x) => x.outcome === 'done'), `${rows.length} rows`);
    }

    // 5. Guide moves the open screen; Stop; then refused.
    {
      const m = await call('PUT', `${P}/agent/mode`, tok.owner, { person: OWNER.email, mode: 'guide' });
      check('the owner turns Guide on for themselves', m.status === 200 && m.body?.mode === 'guide', `${m.status}`);
      const { ctx, page, errors } = await newPage(browser, tok.owner);
      try {
        await open(page, OPS);
        await page.waitForFunction(() => /Guide mode/.test(document.querySelector('[data-testid="ops-dock-mode"]')?.textContent || ''), null, { timeout: 15_000 });
        await page.waitForTimeout(500); // the stream has opened (the dock shows Guide once the mode loads)
        const nav = await intent(tok.owner, { type: 'navigate', screen: 'payments', action: 'payments.open' }, AGENT);
        check('in Guide an agent navigate is done', nav.status === 200 && nav.body?.outcome === 'done', `${nav.status} ${nav.body?.outcome} ${nav.body?.reason ?? ''}`);
        const moved = await page.waitForURL((u) => u.pathname === `${OPS}/payments`, { timeout: 15_000 }).then(() => true).catch(() => false);
        check('the open screen moved to Payments', moved, page.url());
        await page.click('[data-testid="ops-dock-stop"]');
        const answer = await page.waitForFunction(() => /Answer mode/.test(document.querySelector('[data-testid="ops-dock-mode"]')?.textContent || ''), null, { timeout: 15_000 }).then(() => true).catch(() => false);
        check('Stop drops to Answer on screen', answer);
        const after = await intent(tok.owner, { type: 'navigate', screen: 'today', action: 'today.open' }, AGENT);
        check('after Stop an agent navigate is refused', after.body?.outcome === 'refused', `${after.status} ${after.body?.reason}`);
        await page.waitForTimeout(1500);
        check('and the screen did not move', new URL(page.url()).pathname === `${OPS}/payments`, page.url());
        await shot(page, 'guide-after-stop');
        consoleErrors.push(...errors.map((e) => `guide: ${e}`));
      } finally { await ctx.close(); }
    }

    const distinct = [...new Set(consoleErrors.map((e) => e.replace(/^[^:]+: /, '')).filter((e) => !/^Failed to load resource/.test(e)))];
    check('zero console errors on the workspace', consoleErrors.length === 0, `${consoleErrors.length} lines; distinct: ${distinct.join(' | ')}`);
    const after = await counts(db);
    const grew = OUTBOUND.filter((t) => typeof before[t] !== 'number' || after[t] !== before[t]);
    check('nothing was sent or queued to send (outbound tables unchanged)', grew.length === 0, grew.map((t) => `${t} ${before[t]}->${after[t]}`).join(', '));
  } finally {
    await browser.close();
    // The audit log is append-only by design (the database refuses deletes); the run leaves its rows, marked with RUN.
    for (const id of approvalIds) { try { await db.query('DELETE FROM admissions_ops_approvals WHERE id = $1', [id]); } catch (e) { console.log(`note  approval ${id} left in place (${e.message.slice(0, 80)})`); } }
    try { await db.query('DELETE FROM admissions_ops_agent_modes WHERE person = $1', [OWNER.email]); } catch (e) { console.log(`note  mode row left (${e.message.slice(0, 80)})`); }
    await db.end();
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed. Screenshots: ${safeScreenshot ? SHOTS : 'not taken (captureHelpers unavailable)'}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(JSON.stringify({ event: 'admissions_ops_e2e_setup_failed', outcome: 'failure', error_class: e.name || 'Error', message: String(e.message).slice(0, 300) })); process.exit(2); });
