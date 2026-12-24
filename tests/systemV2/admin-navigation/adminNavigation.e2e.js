/**
 * adminNavigation.e2e.js: the consolidated admin sidebar end to end in a real browser (Admin Navigation, AN3.3).
 *
 *   1. For an owner and two scoped roles: every sidebar entry opens, every tab in its hub's tab bar opens, and no page
 *      is blank (the sidebar marks an active entry and the content area has text).
 *   2. Every one of the owner's 54 old sidebar links (the frozen access snapshot) is checked for what it is: an in-shell
 *      page opens inside a hub with its entry active; a new-tab page resolves to its own route; the external link is
 *      offered as a new-tab tab; a live list (Agents, Contracts) shows its rows and each row opens.
 *   3. Needs you: each row's badge equals the count the endpoint returned, rows are biggest first, hub badges add up to
 *      the total, every row opens its queue, and a role with no queues sees no group and no badge.
 *   4. No page crashes because of this build. The stub answers every API with empty data, so some old pages show their
 *      own "Something went wrong" card on it. Every such card is replayed against BASELINE_BUILD_DIR (a build of main,
 *      the release before this one) with the same identity and the same stub: the run FAILS on any card that main does
 *      not show the same way. That is how a crash caused by wrapping a page in a hub, or by Needs you, is caught.
 *   5. No uncaught page error on any in-shell page.
 *
 * LOCAL ONLY. It serves both builds itself on 127.0.0.1 and answers every /api call in the browser with stub data (no
 * backend, no database, nothing can send). A BASE_URL that is not plain-http localhost is refused (lib/localOnly).
 *
 * Usage (repo root):
 *   BUILD_DIR=<this branch's build> BASELINE_BUILD_DIR=<main's build> PW_PATH=<node_modules/playwright> \
 *     node tests/systemV2/admin-navigation/adminNavigation.e2e.js
 * Exit 0 = every check passed · 1 = a check failed · 2 = refused or could not set up.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { assertLocalOnly } = require('../lib/localOnly');

const ROOT = path.join(__dirname, '..', '..', '..');
const fail2 = (reason) => { console.error(JSON.stringify({ event: 'admin_nav_e2e_refused', outcome: 'failure', error_class: 'ConfigError', reason })); process.exit(2); };
const BUILD = path.resolve(process.env.BUILD_DIR || path.join(ROOT, 'frontend', 'build'));
if (!process.env.BASELINE_BUILD_DIR) fail2('BASELINE_BUILD_DIR (a build of main) is required: it is what tells a stub-data crash from a crash this build causes');
const BASELINE = path.resolve(process.env.BASELINE_BUILD_DIR);
for (const d of [BUILD, BASELINE]) if (!fs.existsSync(path.join(d, 'index.html'))) fail2(`no build at ${d}`);
const SHOTS = process.env.SHOT_DIR || path.join(os.tmpdir(), `adminNavigation-e2e-${Date.now()}`);
const { chromium } = require(process.env.PW_PATH || 'playwright');

// Old links that open in a new tab and leave the admin shell by design (hubsData newTab): the portal bridge and Live Studio.
const OUT_OF_SHELL = ['/admin/ai-training-enter', '/admin/live/studio'];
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
// One sample row per live list, so the Agents and Contracts lists render and their rows can be opened.
const AGENT = { domainKey: 'curriculum', title: 'Sample agent', managerEmail: null, intendedBuilder: 'Builder A', intendedBuilderState: null,
  agentId: 'a1', built: true, studentProjectId: 'p1', repoUrl: null, repoConnected: false, stories: 0, storiesVerified: 0, releases: 0 };
const GOV = { key: 'g1', title: 'Sample contract', deliveryProjectId: 'dp-1', hasActiveIntern: true, assignedInterns: [{ name: 'Intern A' }], staffBuilders: [], closeDate: '2027-03-01' };

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon' };
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let f = path.normalize(path.join(dir, decodeURIComponent((req.url || '/').split('?')[0])));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, 'index.html');
      res.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
}

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
/** Every error card seen on this build: replayed on main's build at the end. */
const cards = [];

async function session(browser, id) {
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
      : u.endsWith('/admin/gov-contracts') ? { scope: 'all', projects: [GOV] }
      : u.endsWith('/admin/agent-factory') ? { agents: [AGENT] }
      : { leads: [], data: [], items: [], rows: [], results: [], students: [], members: [], held: [], heldNote: '', total: 0, page: 1, totalPages: 0 };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { ctx, page, errors, needs, id };
}

async function openPath(s, base, p, { record = true } = {}) {
  const { page } = s;
  await page.goto(`${base}${p}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // /admin/intelligence is the one fullscreen shell: no sidebar by design (adminNavRail.ts), so it is judged on content.
  const fullscreen = new URL(`${base}${p}`).pathname === '/admin/intelligence';
  try {
    await page.waitForSelector(fullscreen ? '#root *' : '#admin-sidebar', { timeout: 20000 });
  } catch (e) {
    // Reported as that page failing, so one bad page does not hide every check after it.
    return { path: await page.evaluate(() => location.pathname), active: null, contentChars: 0, card: null, noShell: true };
  }
  await page.waitForTimeout(600);
  const r = await page.evaluate((fs) => {
    const content = fs ? document.getElementById('root') : document.querySelector('.admin-content');
    const text = (content?.innerText || '').trim();
    // A page can hold several cards (one per panel); all of them, sorted, so the comparison does not depend on order.
    const msgs = [...text.matchAll(/Something went wrong\s*\n+\s*([^\n]*)/g)].map((x) => x[1].trim() || '(no message)').sort();
    return { path: location.pathname, active: fs ? 'fullscreen' : (document.querySelector('#admin-sidebar .admin-nav-link.active')?.textContent?.trim() || null),
      contentChars: text.length, card: msgs.length ? msgs.join(' + ') : null,
      // The page frame's title (hub title or page header). A crash this build causes in the frame takes it out.
      title: (content?.querySelector('h1')?.innerText || '').trim() || null };
  }, fullscreen);
  if (record && r.card) cards.push({ id: s.id.id, path: p, card: r.card, title: r.title });
  return r;
}
const opened = (r) => !!r.active && r.contentChars >= 10;

/** Every entry, then every in-app tab of its hub, for one identity. */
async function walkEntries(base, browser, id) {
  const s = await session(browser, id);
  try {
    await openPath(s, base, '/admin/dashboard');
    const entries = await s.page.$$eval('.admin-nav-section > .admin-nav-group > a.admin-nav-link', (as) =>
      as.filter((a) => !a.target).map((a) => ({ label: a.childNodes[1]?.textContent?.trim() || a.textContent.trim(), href: a.getAttribute('href') })));
    check(`${id.id}: the sidebar has entries`, entries.length > 0, `${entries.length}`);
    let tabsSeen = 0; const blank = [];
    for (const e of entries) {
      const r = await openPath(s, base, e.href);
      if (!opened(r)) blank.push(`${e.label} ${r.path}`);
      const tabs = await s.page.$$eval('[data-testid="hub-tab-bar"] a.hub-tab-link:not([target])', (as) => as.map((a) => a.getAttribute('href')));
      for (const t of tabs) { tabsSeen += 1; if (!opened(await openPath(s, base, t))) blank.push(`tab ${t}`); }
    }
    check(`${id.id}: every entry and every tab opens and is not blank`, blank.length === 0, blank.length ? blank.join('; ') : `${entries.length} entries, ${tabsSeen} tabs`);
    check(`${id.id}: no uncaught page error`, s.errors.length === 0, s.errors.slice(0, 3).join(' | '));
  } finally { await s.ctx.close(); }
}

async function needsYouChecks(base, browser, id) {
  const s = await session(browser, id);
  try {
    await openPath(s, base, '/admin/dashboard');
    // Open "Show N more" first, so every row is on screen to compare.
    const more = await s.page.$('[data-testid="needs-you"] .admin-nav-needs__more');
    if (more) { await more.click(); await s.page.waitForTimeout(200); }
    const seen = await s.page.evaluate(() => {
      const g = document.querySelector('[data-testid="needs-you"]');
      const num = (el) => { const b = el?.querySelector('.admin-nav-badge > span[aria-hidden="true"]'); return b ? Number(b.textContent) : null; };
      return {
        group: !!g,
        rows: g ? Array.from(g.querySelectorAll('a[data-needs-you]')).map((a) => ({ key: a.dataset.needsYou, count: num(a), href: a.getAttribute('href') })) : [],
        hubs: Array.from(document.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-link')).map((a) => ({ count: num(a) })),
        anyBadge: document.querySelectorAll('[data-testid="needs-you-badge"]').length,
      };
    });
    const positive = s.needs.rows.filter((r) => r.count > 0);
    if (positive.length === 0) {
      check(`${id.id}: no queues, so no Needs you group and no badge`, !seen.group && seen.anyBadge === 0);
      return;
    }
    await s.page.locator('#admin-sidebar').screenshot({ path: path.join(SHOTS, `${id.id.replace(/[^a-z0-9]+/gi, '_')}-sidebar.png`) });
    const fmt = (rows) => JSON.stringify(rows.map((r) => [r.key, r.count]).sort());
    check(`${id.id}: each Needs you row equals the endpoint`, fmt(positive) === fmt(seen.rows), fmt(seen.rows));
    const order = seen.rows.map((r) => r.count);
    check(`${id.id}: rows are biggest first`, order.every((c, i) => i === 0 || c <= order[i - 1]));
    const total = positive.reduce((a, r) => a + r.count, 0);
    const hubSum = seen.hubs.reduce((a, h) => a + (h.count || 0), 0);
    check(`${id.id}: hub badges add up to the endpoint total`, hubSum === total, `${hubSum} of ${total}`);
    const bad = [];
    for (const r of seen.rows) if (!opened(await openPath(s, base, r.href))) bad.push(r.href);
    check(`${id.id}: every Needs you row opens its queue`, bad.length === 0, bad.join(', '));
    check(`${id.id}: no uncaught page error on Needs you`, s.errors.length === 0, s.errors.slice(0, 3).join(' | '));
  } finally { await s.ctx.close(); }
}

/** Each of the 54 old links, checked for what it actually is (never just counted). */
async function oldLinks(base, browser) {
  const s = await session(browser, OWNER);
  try {
    const all = snapshot.identities[OWNER.id].visible;
    const kind = (v) => (v.from.startsWith('live:') ? 'live' : /^https:\/\//.test(v.from) ? 'external'
      : OUT_OF_SHELL.includes(v.from) ? 'newtab' : v.from.startsWith('/admin') ? 'shell' : 'unknown');
    const unknown = all.filter((v) => kind(v) === 'unknown').map((v) => v.from);
    check('owner: every old link is a known kind (in shell, new tab, external, live list)', unknown.length === 0, unknown.join(', '));

    const shell = all.filter((v) => kind(v) === 'shell');
    const bad = [];
    for (const v of shell) if (!opened(await openPath(s, base, v.href))) bad.push(v.href);
    check(`owner: all ${shell.length} in-shell old links open inside a hub with their entry active`, bad.length === 0, bad.join(', '));
    check('owner: no uncaught page error across the in-shell old links', s.errors.length === 0, s.errors.slice(0, 3).join(' | '));

    const newtab = all.filter((v) => kind(v) === 'newtab');
    const outside = [];
    for (const v of newtab) { const r = await openPath(s, base, v.href, { record: false }); if (!r.noShell || r.path !== v.href) outside.push(`${v.href} -> ${r.path}`); }
    check(`owner: the ${newtab.length} new-tab old links resolve to their own pages (outside the shell by design)`, outside.length === 0, outside.join(', '));
    // Their tab must also open in a new tab, not inside the shell.
    await openPath(s, base, '/admin/accelerator', { record: false });
    const studioTab = await s.page.$('[data-testid="hub-tab-bar"] a[href="/admin/live/studio"][target="_blank"]');
    check('owner: Live Studio is offered as a new-tab tab', !!studioTab);

    for (const v of all.filter((x) => kind(x) === 'external')) {
      await openPath(s, base, '/admin/students', { record: false });
      const a = await s.page.$(`[data-testid="hub-tab-bar"] a[href="${v.href}"][target="_blank"]`);
      check(`owner: the external old link ${v.href} is offered as a new-tab tab`, !!a);
    }

    for (const v of all.filter((x) => kind(x) === 'live')) {
      const src = v.from.slice('live:'.length);
      await openPath(s, base, '/admin/dashboard', { record: false });
      const rows = await s.page.$$eval(`.admin-nav-sublist[data-list$="::${src}"] a.admin-nav-link`, (as) => as.map((a) => a.getAttribute('href')));
      const r = rows[0] ? await openPath(s, base, rows[0]) : null;
      check(`owner: the live list ${v.from} shows its row and the row opens`, rows.length === 1 && !!r && opened(r), `${rows.length} row(s)${r ? `, ${r.path}` : ''}`);
    }
  } finally { await s.ctx.close(); }
}

/**
 * Replays every page that showed an error card on main's build, 3 times, with the same identity and stub. Messages are
 * not compared: several pages throw on whichever stub-shaped answer lands first, so the message changes run to run.
 * What a crash caused by THIS build changes is deterministic, and it is what fails the run:
 *   - the page never shows a card on main (in 3 visits), or
 *   - the page's frame title (its h1) is there on main but missing or different on this build, which is what a crash
 *     in the hub wrapper or the shell looks like (the shell's boundary replaces the frame, not just the page body).
 */
const TRIES = 3;
async function compareCards(baseline, browser) {
  const regressions = [];
  // Pages whose own layout crashes on the stub on main too (no h1 on either build): judged on "main shows a card" only.
  const untitled = [];
  let matched = 0;
  const pages = new Map();
  for (const c of cards) if (!pages.has(`${c.id} ${c.path}`)) pages.set(`${c.id} ${c.path}`, c);
  const byId = new Map();
  for (const c of pages.values()) { if (!byId.has(c.id)) byId.set(c.id, []); byId.get(c.id).push(c); }
  for (const [id, list] of byId) {
    const s = await session(browser, identities.find((i) => i.id === id));
    try {
      for (const c of list) {
        let carded = false; const titles = new Set();
        for (let i = 0; i < TRIES; i += 1) { const r = await openPath(s, baseline, c.path, { record: false }); carded = carded || !!r.card; if (r.title) titles.add(r.title); }
        if (!titles.size) untitled.push(c.path);
        else if (titles.has(c.title)) matched += 1;
        if (!carded) regressions.push(`${id} ${c.path}: crashes on this build only ("${c.card}")`);
        else if (titles.size && !titles.has(c.title)) regressions.push(`${id} ${c.path}: frame title "${c.title}" on this build, "${[...titles].join('/')}" on main`);
      }
    } finally { await s.ctx.close(); }
  }
  check(`no page crashes because of this build (${pages.size} page(s) with a stub-data card, each replayed ${TRIES}x on main)`, regressions.length === 0, regressions.slice(0, 5).join(' | '));
  if (pages.size) console.log(`NOTE  ${pages.size} page(s) show their own error card on empty stub data, as they do on main: ${matched} with the frame title matching main, ${untitled.length} where main shows no title, judged on main showing a card only (${new Set(untitled).size} distinct page(s) across identities: ${[...new Set(untitled)].join(', ')})`);
}

(async () => {
  const server = await serve(BUILD);
  const baseServer = await serve(BASELINE);
  const { base, baseline } = assertLocalOnly({
    base: process.env.BASE_URL || `http://127.0.0.1:${server.address().port}`,
    baseline: `http://127.0.0.1:${baseServer.address().port}`,
  });
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge', headless: process.env.HEADED !== '1' });
  try {
    for (const id of [OWNER, ...SCOPED]) await walkEntries(base, browser, id);
    for (const id of [OWNER, ...SCOPED]) await needsYouChecks(base, browser, id);
    await oldLinks(base, browser);
    await compareCards(baseline, browser);
  } catch (e) {
    check('the run finished', false, e && e.message);
  } finally { await browser.close(); server.close(); baseServer.close(); }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} of ${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exit(passed === results.length ? 0 : 1);
})();
