/**
 * weeklyLiveCockpit.e2e.js: browser proof that every Studio deck carries the Ep 2 / Ep 3 hand patches
 * (Basecamp WL9.6), so a Rebuild no longer drops them.
 *
 *     PW_CHANNEL=msedge node tests/systemV2/weeklyLiveCockpit.e2e.js
 *
 * Renders a deck with the real renderer and live injection, serves it from the same origin as the check-in
 * page (as production does), opens it the way Present does, and checks:
 *   - the presenter window is the four-column cockpit: notes, class chat, what attendees see, Live room;
 *   - the chat pane opens the chat by itself, and the Live room pane opens the Live tab by itself;
 *   - a pane's Reload button reloads only that pane;
 *   - the lobby's Copy link button and the link itself copy the check-in link and do NOT advance the deck;
 *   - the hot seat slide says Everyone, and all nine agenda rows fit a 1366x768 laptop screen.
 * Every request is intercepted. Exit 1 on any failure.
 */
const path = require('path');
require(process.env.TS_NODE_PATH || 'ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const PW = require(process.env.PW_PATH || 'playwright');

const backend = path.join(__dirname, '..', '..', 'backend', 'src');
const { renderDeck } = require(path.join(backend, 'services/weeklyLive/deck/deckRender'));
const { sampleBlueprint } = require(path.join(backend, 'services/weeklyLive/deck/__tests__/sampleBlueprint'));
const { injectCustomDeckLive } = require(path.join(backend, 'services/classKit/customDeck'));

const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const ORIGIN = 'https://site.test';
const CHECKIN = `${ORIGIN}/checkin/s1`;
// The check-in page as the cockpit sees it: a chat button that opens the chat panel.
const CHECKIN_PAGE = '<!doctype html><html><head></head><body><button data-testid="chat-open" onclick="var p=document.createElement(\'div\');p.className=\'cbchat-panel\';p.setAttribute(\'data-testid\',\'chat-panel\');p.textContent=\'Chat\';document.body.appendChild(p);this.remove();">Chat</button></body></html>';
const STUDIO_PAGE = '<!doctype html><html><body><button id="ws-tab-live" onclick="document.body.setAttribute(\'data-tab\',\'live\')">Live</button></body></html>';

(async () => {
  const bp = sampleBlueprint();
  // Nine agenda rows, the Ep 3 case that ran off a laptop screen.
  const { html } = renderDeck({ blueprint: bp, title: 'Stop Doing It Nightly', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: ORIGIN });
  const live = injectCustomDeckLive(html, {
    enabled: true, sessionId: 's1', liveStateUrl: `${ORIGIN}/api/live-state`, broadcastUrl: `${ORIGIN}/api/broadcast`, surveyUrl: `${ORIGIN}/api/survey`, token: 'tok',
    checkinUrl: CHECKIN, qrSvg: '<svg data-test="qr" width="10" height="10"></svg>',
  });

  const browser = await PW.chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  const errors = []; const hits = { checkin: 0, studio: 0 };
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u === `${ORIGIN}/deck`) return route.fulfill({ status: 200, contentType: 'text/html', body: live });
    if (u.startsWith(CHECKIN)) { hits.checkin += 1; return route.fulfill({ status: 200, contentType: 'text/html', body: CHECKIN_PAGE }); }
    if (u.startsWith(`${ORIGIN}/admin/live/studio/s1`)) { hits.studio += 1; return route.fulfill({ status: 200, contentType: 'text/html', body: STUDIO_PAGE }); }
    if (u.startsWith(`${ORIGIN}/api/`)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, present: 3, poll: null }) });
    if (u.startsWith(ORIGIN)) return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/deck`);
  await page.waitForTimeout(400);
  const active = () => page.evaluate(() => [...document.querySelectorAll('section.slide')].findIndex((s) => s.classList.contains('active')));

  // ---- the lobby: Copy link copies and never advances the deck (opening the presenter by key first) ----
  const popupP = ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null);
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
  const popup = await popupP;
  check('the lobby is on screen', (await active()) === 1);
  await page.locator('section.slide.active button[data-copycheckin]').click();
  await page.waitForTimeout(250);
  check('Copy link puts the check-in link on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === CHECKIN);
  check('the button says it copied', ((await page.locator('section.slide.active button[data-copycheckin]').textContent()) || '').startsWith('Copied'));
  check('clicking Copy link does not advance the deck', (await active()) === 1);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.locator('section.slide.active .url[data-copycheckin]').click();
  await page.waitForTimeout(250);
  check('clicking the link itself copies it and does not advance', (await page.evaluate(() => navigator.clipboard.readText())) === CHECKIN && (await active()) === 1);

  // ---- the cockpit ----
  check('the presenter window opened', Boolean(popup));
  if (popup) {
    await popup.waitForTimeout(500);
    const grid = await popup.evaluate(() => { const c = document.querySelector('.cockpit'); return c ? getComputedStyle(c).gridTemplateColumns.split(' ').length : 0; });
    check('it is the four-column cockpit', grid === 4, `${grid} columns`);
    const srcs = await popup.evaluate(() => ['cbChat', 'cbView', 'cbLive'].map((id) => document.getElementById(id)?.getAttribute('src')));
    check('chat and attendee panes show the check-in page; the Live pane shows Studio for this class', srcs[0] === CHECKIN && srcs[1] === CHECKIN && srcs[2] === `${ORIGIN}/admin/live/studio/s1`, srcs.join(' | '));
    check('the presenter notes are still there', (await popup.locator('#pv').textContent()).length > 0);
    // The cockpit opens the chat on one 1.5 s tick and fills the pane with it on the next.
    await popup.waitForFunction(() => { try { const p = document.getElementById('cbChat').contentDocument.querySelector('[data-testid="chat-panel"]'); return Boolean(p) && getComputedStyle(p).position === 'fixed'; } catch (e) { return false; } }, null, { timeout: 6000 }).catch(() => null);
    const chat = await popup.evaluate(() => { const d = document.getElementById('cbChat').contentDocument; const p = d && d.querySelector('[data-testid="chat-panel"]'); return p ? getComputedStyle(p).position : null; });
    check('the chat pane opens the chat by itself, full pane', chat === 'fixed', String(chat));
    await popup.waitForFunction(() => { try { return document.getElementById('cbLive').contentDocument.body.getAttribute('data-tab') === 'live'; } catch (e) { return false; } }, null, { timeout: 5000 }).catch(() => null);
    check('the Live room pane opens the Live tab by itself', await popup.evaluate(() => document.getElementById('cbLive').contentDocument.body.getAttribute('data-tab') === 'live'));
    const before = { ...hits };
    await popup.locator('button[data-reload="cbView"]').click(); await popup.waitForTimeout(500);
    check('Reload reloads only that pane', hits.checkin === before.checkin + 1 && hits.studio === before.studio, `check-in ${before.checkin}->${hits.checkin}, studio ${before.studio}->${hits.studio}`);
    const nav = await popup.evaluate(() => { const n = document.querySelector('.c1 .nav'); const r = n.getBoundingClientRect(); return r.width > 0 && r.right <= document.querySelector('.c1').getBoundingClientRect().right + 1; });
    check('Back and Next stay inside the notes column', nav);
  }

  // ---- hot seat and agenda ----
  check('the hot seat slide says Everyone', (await page.locator('section.slide').nth(12).locator('.stepbadge').textContent()).includes('Everyone'));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(500);
  check('the agenda is on screen', (await active()) === 2);
  const rows = await page.evaluate(() => [...document.querySelectorAll('section.slide.active .agrow')].map((r) => r.getBoundingClientRect().bottom));
  check('all agenda rows fit a 1366x768 screen', rows.length >= 9 && Math.max(...rows) <= 768, `${rows.length} rows, last ends at ${Math.round(Math.max(...rows))}px`);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
