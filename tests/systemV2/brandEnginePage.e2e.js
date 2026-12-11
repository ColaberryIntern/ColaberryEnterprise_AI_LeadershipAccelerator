/**
 * brandEnginePage.e2e.js: browser proof for the Brand engine approval page (Basecamp BE2.2).
 *
 *     SERVE_DIR=frontend/build PW_CHANNEL=msedge SHOTS=some/dir node tests/systemV2/brandEnginePage.e2e.js
 *     BASE_URL=http://localhost:3000 node tests/systemV2/brandEnginePage.e2e.js
 *
 * Every API call is answered inside the browser (page.route), so it needs only the built frontend and
 * never reads or writes real data. The fake queue behaves like the BE2.1 routes: approve queues the
 * post, an edit after approval sends it back to draft at the next revision, skip frees the slot.
 * At 360, 768 and 1280 px it checks: Today and This week render, nothing scrolls sideways, the page
 * throws no errors; at 360 px, approve then edit shows "Needs approval again", and skip asks first.
 * The server is a small static server with the SPA fallback (python -m http.server has none, so a
 * deep link to /admin/marketing/brand-engine would 404). Set PLAYWRIGHT_MODULE (or PW_PATH) to a
 * playwright install when this checkout has none. Exit 1 on any failure.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const PW = require(process.env.PLAYWRIGHT_MODULE || process.env.PW_PATH || 'playwright');

const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const IMG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#dbeafe"/><text x="40" y="210" font-size="40" fill="#1a365d">SAMPLE screen</text></svg>')}`;
const DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
const PILLARS = [['teardown', 'carousel'], ['build_log', 'multi_image'], ['point_of_view', 'text'], ['this_week_in_ai', 'video'], ['ask_the_room', 'poll'], ['road_notes', 'single_image'], ['weekly_split', 'text']];

/** A fresh SAMPLE week: 14 slots, two today (Fri 2026-12-11), one open slot. */
function freshWeek() {
  const week = [];
  DAYS.forEach((d, i) => ['am', 'pm'].forEach((key, k) => {
    const id = `00000000-0000-4000-8000-0000000000${String(i * 2 + k).padStart(2, '0')}`;
    const at = `${d}T${key === 'am' ? '13:45' : '18:15'}:00.000Z`;
    const [pillar, format] = PILLARS[(i + k) % PILLARS.length];
    const open = i === 5 && k === 1; // Sat pm: an open slot with no post
    week.push({
      id, local_date: d, slot_key: key, scheduled_for: at, pillar, format, state: open ? 'open' : (i < 4 ? 'scheduled' : 'drafted'),
      item: open ? null : {
        id: `item-${id}`, status: i < 4 ? 'scheduled' : 'draft', revision: 2, title: null, scheduled_for: i < 4 ? at : null,
        body: `SAMPLE post for ${d} ${key}.\nOur intake team used to re-key every form by hand. This week an agent reads each form and files it, and a person approves anything over the limit. A long unbroken token to prove wrapping: https://example.com/a/very/long/path/that/would/otherwise/push/the/card/sideways/on/a/phone`,
        media: format.includes('image') || format === 'carousel' ? [{ url: IMG, mime_type: 'image/svg+xml', alt_text: 'SAMPLE before screen', position: 0 }, { url: IMG, mime_type: 'image/svg+xml', alt_text: 'SAMPLE after screen', position: 1 }] : [],
      },
    });
  }));
  return { brand_id: BRAND, week_start: DAYS[0], today: '2026-12-11', week, get today_slots() { return this.week.filter((s) => s.local_date === this.today); } };
}

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let f = path.join(dir, decodeURIComponent(req.url.split('?')[0]));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
}

async function open(browser, base, width) {
  const state = freshWeek();
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript(() => {
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '');
    localStorage.setItem('admin_token', `${b64({ alg: 'HS256' })}.${b64({ sub: 'u', email: 'a@example.com', role: 'super_admin', exp: 4102444800 })}.x`);
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const view = () => ({ brand_id: state.brand_id, week_start: state.week_start, today: state.today, today_slots: state.today_slots, week: state.week });
  const strip = (s) => ({ ...s, item: s.item && { ...s.item, media: undefined } });
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url()).pathname;
    const m = /\/brand-content\/queue\/([^/]+)\/(approve|edit|reschedule|skip)$/.exec(u);
    if (m && req.method() === 'POST') {
      const slot = state.week.find((s) => s.id === m[1]);
      const body = req.postDataJSON() || {};
      if (!slot) return json(route, { error: 'Slot not found', error_class: 'NotFound' }, 404);
      if (m[2] !== 'skip' && slot.item && body.revision !== slot.item.revision) return json(route, { error: `You approved revision ${body.revision}; the post is now revision ${slot.item.revision}.`, error_class: 'StaleRevision' }, 409);
      if (m[2] === 'approve') { slot.state = 'scheduled'; slot.item.status = 'scheduled'; slot.item.scheduled_for = slot.scheduled_for; return json(route, { slot: strip(slot), already: false }); }
      if (m[2] === 'edit') {
        const was = slot.state === 'scheduled' || slot.state === 'approved';
        slot.item.body = body.body; slot.item.revision += 1; slot.item.status = 'draft'; slot.state = 'drafted'; slot.item.scheduled_for = null;
        return json(route, { slot: strip(slot), invalidated: was, composer_url: `/admin/marketing/composer/${slot.item.id}` });
      }
      if (m[2] === 'reschedule') { slot.scheduled_for = new Date(body.scheduled_for).toISOString(); if (slot.item) { slot.item.revision += 1; slot.state = 'drafted'; } return json(route, { slot: strip(slot) }); }
      slot.state = 'skipped'; slot.item = null; slot.reason = 'Skipped';
      return json(route, { slot: { id: slot.id, local_date: slot.local_date, slot_key: slot.slot_key, scheduled_for: slot.scheduled_for, pillar: slot.pillar, format: slot.format, state: slot.state, item: null }, already: false });
    }
    if (u.endsWith('/brand-content/queue')) return json(route, view());
    if (u === '/api/admin/brands') return json(route, { brands: [{ id: BRAND, tenant_id: 't', slug: 'workflow-architect', name: 'The Workflow Architect (SAMPLE)', status: 'active' }], scope_mode: 'scoped' });
    return json(route, u.endsWith('/me') ? { role: 'super_admin', sections: ['brands'], has_portal_account: true } : {});
  });
  await page.goto(`${base}/admin/marketing/brand-engine?brand=${BRAND}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await page.waitForSelector('[data-testid="today-panel"]', { timeout: 20000 });
  } catch (e) {
    const text = (await page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 600);
    throw new Error(`${width}px: the page never showed Today. URL ${page.url()}; errors: ${errors.join(' | ') || 'none'}; text: ${text}`);
  }
  await page.waitForTimeout(400);
  return { ctx, page, errors };
}

const noSideways = (page) => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
const statusOf = (page, id) => page.textContent(`[data-testid="queue-post-${id}"] [data-testid="post-status"]`);

async function main() {
  const server = process.env.SERVE_DIR ? await serve(path.resolve(process.env.SERVE_DIR)) : null;
  const base = server ? `http://127.0.0.1:${server.address().port}` : (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const browser = await PW.chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const shots = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  try {
    for (const width of [360, 768, 1280]) {
      const { ctx, page, errors } = await open(browser, base, width);
      const today = await page.$$('[data-testid="today-panel"] [data-testid^="queue-post-"]');
      check(`${width}px Today shows today's two posts`, today.length === 2, `${today.length}`);
      check(`${width}px Today: a post shows its media preview`, (await page.$$('[data-testid="today-panel"] [data-testid="post-media"] img')).length >= 1);
      let [sw, cw] = await noSideways(page);
      check(`${width}px Today: no sideways scroll`, sw === cw, `${sw} vs ${cw}`);
      if (shots) await page.screenshot({ path: path.join(shots, `brand-engine-today-${width}.png`), fullPage: width === 360 });

      await page.click('[data-tab="week"]');
      await page.waitForSelector('[data-testid="week-grid"]');
      const days = await page.$$('[data-testid^="week-day-"]');
      const cells = await page.$$('[data-testid^="week-slot-"]');
      check(`${width}px This week: 7 days, 14 slots`, days.length === 7 && cells.length === 14, `${days.length} days, ${cells.length} slots`);
      await page.click('[data-testid="week-slot-00000000-0000-4000-8000-000000000002"]');
      await page.waitForSelector('[data-testid="week-panel"] [data-testid="queue-post-00000000-0000-4000-8000-000000000002"]');
      [sw, cw] = await noSideways(page);
      check(`${width}px This week with a slot open: no sideways scroll`, sw === cw, `${sw} vs ${cw}`);
      if (shots) await page.screenshot({ path: path.join(shots, `brand-engine-week-${width}.png`), fullPage: width === 360 });

      if (width === 360) {
        await page.click('[data-tab="today"]');
        const a = '00000000-0000-4000-8000-000000000008';
        const b = '00000000-0000-4000-8000-000000000009';
        check('360px a post starts as Needs approval', (await statusOf(page, a)) === 'Needs approval', await statusOf(page, a));
        await page.click(`[data-testid="queue-post-${a}"] [data-action="approve"]`);
        await page.waitForFunction((id) => document.querySelector(`[data-testid="queue-post-${id}"] [data-testid="post-status"]`)?.textContent === 'Approved and queued', a, { timeout: 5000 }).catch(() => {});
        check('360px Approve: the post shows Approved and queued', (await statusOf(page, a)) === 'Approved and queued', await statusOf(page, a));
        await page.click(`[data-testid="queue-post-${a}"] [data-action="edit"]`);
        await page.fill(`[data-testid="queue-post-${a}"] textarea`, 'SAMPLE edited after approval.');
        await page.click(`[data-testid="queue-post-${a}"] [data-action="save-edit"]`);
        await page.waitForFunction((id) => document.querySelector(`[data-testid="queue-post-${id}"] [data-testid="post-status"]`)?.textContent === 'Needs approval again', a, { timeout: 5000 }).catch(() => {});
        check('360px approve then edit: Needs approval again', (await statusOf(page, a)) === 'Needs approval again', await statusOf(page, a));
        check('360px the edited text is shown', (await page.textContent(`[data-testid="queue-post-${a}"] [data-testid="post-body"]`)) === 'SAMPLE edited after approval.');
        await page.click(`[data-testid="queue-post-${b}"] [data-action="skip"]`);
        check('360px Skip asks before doing anything', (await page.$(`[data-testid="queue-post-${b}"] [data-action="confirm-skip"]`)) !== null);
        await page.click(`[data-testid="queue-post-${b}"] [data-action="confirm-skip"]`);
        await page.waitForSelector(`[data-testid="queue-post-${b}"] [data-testid="post-empty"]`, { timeout: 5000 }).catch(() => {});
        check('360px Skip frees the slot', /Skipped/.test((await page.textContent(`[data-testid="queue-post-${b}"]`)) || ''));
        [sw, cw] = await noSideways(page);
        check('360px after the actions: no sideways scroll', sw === cw, `${sw} vs ${cw}`);
        if (shots) await page.screenshot({ path: path.join(shots, 'brand-engine-after-actions-360.png'), fullPage: true });
      }
      check(`${width}px no page errors`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
    if (server) server.close();
  }
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
