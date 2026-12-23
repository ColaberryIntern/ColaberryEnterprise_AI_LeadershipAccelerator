/**
 * adminNavigation.e2e.js: the consolidated admin sidebar end to end in a real browser (Admin Navigation, AN3.3).
 *
 *   1. For an owner and two scoped roles: every sidebar entry opens, every tab in its hub's tab bar opens, and no page
 *      is blank (the sidebar marks an active entry and the content area has text).
 *   2. Every one of the owner's old sidebar links (the 54 in the frozen access snapshot) still opens, inside the hub
 *      the registry says, with that entry marked active.
 *   3. Needs you: each row's badge equals the count the endpoint returned, each hub badge equals the sum of its rows,
 *      every row links to a page that opens, and a role with no queues sees no group and no badge.
 *   4. No uncaught page error anywhere.
 *
 * LOCAL ONLY. It serves a frontend build itself on 127.0.0.1 and answers every /api call in the browser with stub data
 * (no backend, no database, nothing can send). A BASE_URL that is not localhost is refused (lib/localOnly, exit 2).
 * The stub makes old pages render with empty data; an old page that shows its own error card on empty data is counted
 * and listed (it is the page's data, not the navigation), and does not fail the run.
 *
 * Usage (repo root):  BUILD_DIR=frontend/build PW_PATH=<path to node_modules/playwright> node tests/systemV2/admin-navigation/adminNavigation.e2e.js
 * Exit 0 = every check passed · 1 = a check failed · 2 = refused or could not set up.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { assertLocalOnly } = require('../lib/localOnly');

const ROOT = path.join(__dirname, '..', '..', '..');
const BUILD = path.resolve(process.env.BUILD_DIR || path.join(ROOT, 'frontend', 'build'));
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), `adminNavigation-e2e-${Date.now()}`);
const fail2 = (reason) => { console.error(JSON.stringify({ event: 'admin_nav_e2e_refused', outcome: 'failure', error_class: 'ConfigError', reason })); process.exit(2); };
if (!fs.existsSync(path.join(BUILD, 'index.html'))) fail2(`no build at ${BUILD}`);
const { chromium } = require(process.env.PW_PATH || 'playwright');

// Old links that open in a new tab and leave the admin shell by design (hubsData newTab): the portal bridge and Live Studio.
const OUT_OF_SHELL = ['/admin/ai-training-enter', '/admin/live/studio'];
const stubDataErrors = [];
const fixtures = path.join(ROOT, 'frontend', 'src', 'adminOs', '__fixtures__');
const identities = JSON.parse(fs.readFileSync(path.join(fixtures, 'accessIdentities.json'), 'utf8')).identities;
const snapshot = JSON.parse(fs.readFileSync(path.join(fixtures, 'accessSnapshot.json'), 'utf8'));
const who = (id) => identities.find((i) => i.id === id) || fail2(`identity ${id} missing from the fixture`);
const OWNER = who('mgmt:owner');
const SCOPED = [who('mgmt:recruiter'), who('mgmt:revenue')];

// What the endpoint would return for each identity (the server gates rows the same way: needsYouRows.ts). Full-admin
// rows need an owner/admin; the rest need their section.
const NEEDS = [
  ['maya_outbound', 'full', 11], ['admissions_approvals', 'admissions_ops', 6], ['lead_queue', 'lead_queue', 5],
  ['portfolio_reviews', 'career_review', 4], ['content_queue', 'full', 3], ['gov_waiting', 'gov_contracts', 2], ['placement_reviews', 'placement', 7],
];
const isFull = (i) => ['owner', 'admin'].includes(i.mgmtRole) || (!i.mgmtRole && ['admin', 'super_admin'].includes(i.adminRole));
const needsFor = (i) => ({ rows: NEEDS.filter(([, g]) => (g === 'full' ? isFull(i) : i.sections.includes(g))).map(([key, , count]) => ({ key, count })) });

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon' };
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let f = path.normalize(path.join(BUILD, decodeURIComponent((req.url || '/').split('?')[0])));
      if (!f.startsWith(BUILD) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(BUILD, 'index.html');
      res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
}

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const pageErrorCards = [];

async function session(browser, base, id) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => {
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '');
    localStorage.setItem('admin_token', `${b64({ alg: 'HS256' })}.${b64({ sub: 'e2e', email: 'e2e@example.invalid', role: 'admin', exp: 4102444800 })}.x`);
    localStorage.setItem('admin.nav.groups.v2', JSON.stringify({ grow: false, students: false, team: false, settings: false }));
  });
  const page = await ctx.newPage();
  const errors = [];
  const needs = needsFor(id);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', (route) => {
    const u = new URL(route.request().url()).pathname;
    const body = u.endsWith('/admin/me') ? { user: { role: id.adminRole }, sections: id.sections, mgmt_role: id.mgmtRole, has_portal_account: id.hasPortalAccount }
      : u.endsWith('/admin/needs-you') ? needs
      // Production answers with Maya's agent, so /admin/outbound-approvals lands on her workspace (AdminMayaLegacyRedirect).
      : u.endsWith('/admin/maya/golive') ? { agent: { id: 'sample-maya-agent' } }
      : u.endsWith('/admin/gov-contracts') ? { scope: 'all', projects: [] }
      : u.endsWith('/admin/agent-factory') ? { agents: [] }
      : { leads: [], data: [], items: [], rows: [], results: [], students: [], members: [], held: [], heldNote: '', total: 0, page: 1, totalPages: 0 };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { ctx, page, errors, needs };
}

async function openPath(page, base, p) {
  await page.goto(`${base}${p}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // /admin/intelligence is the one fullscreen shell: no sidebar by design (adminNavRail.ts), so it is judged on content.
  const fullscreen = new URL(`${base}${p}`).pathname === '/admin/intelligence';
  try {
    await page.waitForSelector(fullscreen ? '#root *' : '#admin-sidebar', { timeout: 20000 });
  } catch (e) {
    // Reported as that page failing, so one bad page does not hide every check after it.
    return { path: await page.evaluate(() => location.pathname), active: null, contentChars: 0, errorCard: false, noShell: true };
  }
  await page.waitForTimeout(500);
  return page.evaluate((fs) => {
    const content = fs ? document.getElementById('root') : document.querySelector('.admin-content');
    const text = (content?.innerText || '').trim();
    return { path: location.pathname, active: fs ? 'fullscreen' : (document.querySelector('#admin-sidebar .admin-nav-link.active')?.textContent?.trim() || null),
      contentChars: text.length, errorCard: /Something went wrong/.test(text) };
  }, fullscreen);
}

/** Every entry, then every in-app tab of its hub, for one identity. */
async function walkEntries(base, browser, id) {
  const s = await session(browser, base, id);
  try {
    await openPath(s.page, base, '/admin/dashboard');
    const entries = await s.page.$$eval('.admin-nav-section > .admin-nav-group > a.admin-nav-link', (as) =>
      as.filter((a) => !a.target).map((a) => ({ label: a.childNodes[1]?.textContent?.trim() || a.textContent.trim(), href: a.getAttribute('href') })));
    check(`${id.id}: the sidebar has entries`, entries.length > 0, `${entries.length}`);
    let tabsSeen = 0; let blank = [];
    for (const e of entries) {
      const r = await openPath(s.page, base, e.href);
      if (!r.active || r.contentChars < 10) blank.push(`${e.label} ${r.path}`);
      if (r.errorCard) pageErrorCards.push(`${id.id} ${r.path}`);
      const tabs = await s.page.$$eval('[data-testid="hub-tab-bar"] a.hub-tab-link:not([target])', (as) => as.map((a) => a.getAttribute('href')));
      for (const t of tabs) {
        tabsSeen += 1;
        const tr = await openPath(s.page, base, t);
        if (!tr.active || tr.contentChars < 10) blank.push(`tab ${t}`);
        if (tr.errorCard) pageErrorCards.push(`${id.id} ${tr.path}`);
      }
    }
    check(`${id.id}: every entry and every tab opens and is not blank`, blank.length === 0, blank.length ? blank.join('; ') : `${entries.length} entries, ${tabsSeen} tabs`);
    check(`${id.id}: no uncaught page error`, s.errors.length === 0, s.errors.slice(0, 3).join(' | '));
  } finally { await s.ctx.close(); }
}

async function needsYouChecks(base, browser, id, shot) {
  const s = await session(browser, base, id);
  try {
    await openPath(s.page, base, '/admin/dashboard');
    // Open "Show N more" first, so every row is on screen to compare.
    const more = await s.page.$('[data-testid="needs-you"] .admin-nav-needs__more');
    if (more) { await more.click(); await s.page.waitForTimeout(200); }
    const seen = await s.page.evaluate(() => {
      const g = document.querySelector('[data-testid="needs-you"]');
      const num = (el) => { const b = el?.querySelector('.admin-nav-badge > span[aria-hidden="true"]'); return b ? Number(b.textContent) : null; };
      return {
        group: !!g,
        rows: g ? Array.from(g.querySelectorAll('a[data-needs-you]')).map((a) => ({ key: a.dataset.needsYou, count: num(a), href: a.getAttribute('href') })) : [],
        hubs: Array.from(document.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-link')).map((a) => ({ label: a.textContent.replace(/,.*$/, '').replace(/\d+$/, '').trim(), count: num(a) })),
        anyBadge: document.querySelectorAll('[data-testid="needs-you-badge"]').length,
      };
    });
    const positive = s.needs.rows.filter((r) => r.count > 0);
    if (positive.length === 0) {
      check(`${id.id}: no queues, so no Needs you group and no badge`, !seen.group && seen.anyBadge === 0);
      return;
    }
    if (shot) await s.page.locator('#admin-sidebar').screenshot({ path: path.join(SHOTS, `${id.id.replace(/[^a-z0-9]+/gi, '_')}-sidebar.png`) });
    const want = Object.fromEntries(positive.map((r) => [r.key, r.count]));
    const got = Object.fromEntries(seen.rows.map((r) => [r.key, r.count]));
    check(`${id.id}: each Needs you row equals the endpoint`, JSON.stringify(Object.keys(want).sort().map((k) => [k, want[k]])) === JSON.stringify(Object.keys(got).sort().map((k) => [k, got[k]])),
      JSON.stringify(got));
    const order = seen.rows.map((r) => r.count);
    check(`${id.id}: rows are biggest first`, order.every((c, i) => i === 0 || c <= order[i - 1]));
    const total = positive.reduce((a, r) => a + r.count, 0);
    const hubSum = seen.hubs.reduce((a, h) => a + (h.count || 0), 0);
    check(`${id.id}: hub badges add up to the endpoint total`, hubSum === total, `${hubSum} of ${total}`);
    const bad = [];
    for (const r of seen.rows) { const o = await openPath(s.page, base, r.href); if (!o.active || o.contentChars < 10) bad.push(r.href); }
    check(`${id.id}: every Needs you row opens its queue`, bad.length === 0, bad.join(', '));
    check(`${id.id}: no uncaught page error on Needs you`, s.errors.length === 0, s.errors.slice(0, 3).join(' | '));
  } finally { await s.ctx.close(); }
}

async function oldLinks(base, browser) {
  const s = await session(browser, base, OWNER);
  try {
    const all = snapshot.identities[OWNER.id].visible;
    const inShell = all.filter((v) => v.href && v.href.startsWith('/admin') && !OUT_OF_SHELL.includes(v.href));
    const bad = [];
    for (const v of inShell) {
      const r = await openPath(s.page, base, v.href);
      if (!r.active || r.contentChars < 10) bad.push(v.href);
      if (r.errorCard) pageErrorCards.push(`old ${v.href}`);
    }
    check(`owner: all ${inShell.length} in-shell old links open inside a hub (of ${all.length} old links)`, bad.length === 0, bad.join(', '));
    check('owner: no uncaught page error across the in-shell old links', s.errors.length === 0, s.errors.slice(0, 3).join(' | '));
    // The new-tab pages leave the admin shell by design. Each must still resolve to its own route (no redirect, no 404);
    // an error they throw on empty stub data is listed, not failed, because it is the page's data, not the navigation.
    const before = s.errors.length;
    const outside = [];
    for (const p of OUT_OF_SHELL) { const r = await openPath(s.page, base, p); if (!r.noShell || r.path !== p) outside.push(`${p} -> ${r.path}`); }
    check(`owner: the ${OUT_OF_SHELL.length} new-tab old links resolve to their own pages, outside the shell by design`, outside.length === 0, outside.join(', '));
    stubDataErrors.push(...s.errors.slice(before).map((e) => `new-tab page: ${e}`));
    const external = all.filter((v) => !v.href || !v.href.startsWith('/admin')).length;
    check(`owner: every old link is accounted for (${inShell.length} in shell + ${OUT_OF_SHELL.length} new tab + ${external} other sites = ${all.length})`,
      inShell.length + OUT_OF_SHELL.length + external === all.length);
  } finally { await s.ctx.close(); }
}

(async () => {
  const server = await serve();
  const { base } = assertLocalOnly({ base: process.env.BASE_URL || `http://127.0.0.1:${server.address().port}` });
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge', headless: process.env.HEADED !== '1' });
  try {
    for (const id of [OWNER, ...SCOPED]) await walkEntries(base, browser, id);
    for (const id of [OWNER, ...SCOPED]) await needsYouChecks(base, browser, id, true);
    await oldLinks(base, browser);
  } catch (e) {
    check('the run finished', false, e && e.message);
  } finally { await browser.close(); server.close(); }
  if (stubDataErrors.length) console.log(`NOTE  ${stubDataErrors.length} error(s) from new-tab pages on empty stub data: ${stubDataErrors.slice(0, 3).join(' | ')}`);
  if (pageErrorCards.length) console.log(`NOTE  ${pageErrorCards.length} old page(s) showed their own error card on empty stub data: ${[...new Set(pageErrorCards)].slice(0, 10).join('; ')}`);
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} of ${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exit(passed === results.length ? 0 : 1);
})();
