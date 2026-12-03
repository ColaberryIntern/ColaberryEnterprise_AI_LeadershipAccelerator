/**
 * weeklyLiveSurvey.e2e.js: browser proof of the class survey slide (Basecamp WL5.6).
 *
 *     PW_CHANNEL=msedge node tests/systemV2/weeklyLiveSurvey.e2e.js
 *
 * Builds a deck with a survey slide using the real renderer and live injection, opens it the way the
 * Present button does, and drives the survey slide against an intercepted survey endpoint whose answers
 * come from 50 simulated guests (counts and KPIs computed by the real surveyRules). It checks:
 *   - the slide broadcasts an open survey question (kind survey, no options);
 *   - the word chart shows the answers within 3 seconds, then moves BOTH ways when 15 guests change their
 *     answer (the old top word shrinks, the new one grows), again within 3 seconds;
 *   - nothing overflows the chart or the screen at 1440x900 and 1280x720;
 *   - Build the prompt closes answers first (a locked broadcast) and the prompt names only the words on screen;
 *   - the presenter window shows the survey box. Every request is intercepted. Exit 1 on any failure.
 */
const path = require('path');
require(process.env.TS_NODE_PATH || 'ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const PW = require(process.env.PW_PATH || 'playwright');

const backend = path.join(__dirname, '..', '..', 'backend', 'src');
const { renderDeck } = require(path.join(backend, 'services/weeklyLive/deck/deckRender'));
const { sampleBlueprint } = require(path.join(backend, 'services/weeklyLive/deck/__tests__/sampleBlueprint'));
const { injectCustomDeckLive } = require(path.join(backend, 'services/classKit/customDeck'));
const { groupAnswers, surveyKpis, buildPrompt, SURVEY_LIMITS } = require(path.join(backend, 'services/weeklyLive/survey/surveyRules'));

const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const KEY = 'eats-your-week';
const Q = 'What eats your week at work?';
const POOL = ['email', 'weekly status report emails', 'meetings', 'data entry', 'reports', 'scheduling', 'approvals chasing', 'expense reports', 'copy paste between tools', 'onboarding paperwork'];
const opened = new Date(Date.now() - 90_000);
// 50 guests: weighted so "email" leads.
let rows = Array.from({ length: 50 }, (_, n) => {
  const norm = n < 18 ? 'email' : n < 26 ? 'reports' : POOL[n % POOL.length];
  const t = new Date(opened.getTime() + (n + 1) * 1000);
  return { norm, first_at: t, updated_at: t, changes: 0 };
});
const results50 = () => {
  const words = groupAnswers(rows).slice(0, SURVEY_LIMITS.shown);
  return { key: KEY, question: Q, words, kpis: surveyKpis(rows, 50, opened, new Date()), prompt: buildPrompt(Q, words, 'Pick the one we should automate first.') };
};

(async () => {
  const bp = sampleBlueprint();
  const SURVEY_AT = 9;
  bp.slides[SURVEY_AT] = { ...bp.slides[SURVEY_AT], kind: 'survey', title: 'Class survey', headline: 'Class survey', steps: [], survey: { key: KEY, q: Q, ask: 'Pick the one we should automate first.' } };
  const { html } = renderDeck({ blueprint: bp, title: 'Stop Doing It Nightly', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: 'https://site.test' });
  const live = injectCustomDeckLive(html, {
    enabled: true, sessionId: 's1', liveStateUrl: 'https://api.test/live-state', broadcastUrl: 'https://api.test/broadcast', surveyUrl: 'https://api.test/survey', token: 'tok',
    checkinUrl: 'https://site.test/checkin/s1', qrSvg: '<svg data-test="qr" width="10" height="10"></svg>',
  });

  const browser = await PW.chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const sent = []; const errors = []; let surveyReads = 0;
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith('https://api.test/broadcast')) { sent.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); }
    if (u.startsWith('https://api.test/live-state')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ present: 50, poll: null }) });
    if (u.startsWith(`https://api.test/survey/${KEY}?t=tok`)) { surveyReads += 1; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(results50()) }); }
    if (u.startsWith('https://site.test/')) return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('about:blank');
  await page.evaluate((doc) => { document.open(); document.write(doc); document.close(); }, live);
  await page.waitForTimeout(400);

  const popupP = ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null);
  for (let k = 0; k < SURVEY_AT; k++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(80); }
  const popup = await popupP;
  const slide = page.locator(`section[data-survey="${KEY}"]`);
  check('the survey slide is on screen', await slide.evaluate((el) => el.classList.contains('active')));
  const open = sent.filter((b) => b.slide_index === SURVEY_AT).pop() || {};
  check('it broadcasts an open survey question with no options', open.phase === 'question' && open.question && open.question.kind === 'survey' && open.question.key === KEY && open.question.options.length === 0 && open.question.theater.state === 'voting');
  check('the question and its ask travel with the broadcast', open.question && open.question.q === Q && open.question.ask === 'Pick the one we should automate first.');

  const size = (w) => slide.locator(`.w[data-w="${w}"]`).evaluate((el) => parseFloat(getComputedStyle(el).fontSize)).catch(() => 0);
  const t0 = Date.now();
  await page.waitForFunction((k) => document.querySelectorAll(`section[data-survey="${k}"] .w`).length >= 10, KEY, { timeout: 3000 }).catch(() => null);
  const shown1 = await slide.locator('.w').evaluateAll((els) => els.map((e) => e.getAttribute('data-w')));
  check('50 answers appear on the chart within 3 seconds', shown1.length === results50().words.length && Date.now() - t0 <= 3000, `${shown1.length} words in ${Date.now() - t0} ms`);
  check('the answered count and KPIs show', (await slide.locator('[data-answered]').textContent()) === '50' && (await slide.locator('[data-skpis]').textContent()).includes('50 of 50'));
  await page.waitForTimeout(800); // let the size transition settle
  const email1 = await size('email'); const reports1 = await size('reports');
  check('the top answer is drawn biggest', email1 > reports1 && reports1 > 0, `email ${email1}px, reports ${reports1}px`);

  // 15 guests who said "email" change to "reports": email shrinks, reports grows.
  rows = rows.map((r, n) => (n < 15 ? { ...r, norm: 'reports', updated_at: new Date(), changes: 1 } : r));
  const t1 = Date.now();
  await page.waitForFunction(([k]) => { const e = document.querySelector(`section[data-survey="${k}"] .w[data-w="reports"]`); const m = document.querySelector(`section[data-survey="${k}"] .w[data-w="email"]`); return e && m && e.style.fontSize && parseFloat(e.style.fontSize) > parseFloat(m.style.fontSize); }, [KEY], { timeout: 3000 }).catch(() => null);
  const moved = Date.now() - t1;
  await page.waitForTimeout(800);
  const email2 = await size('email'); const reports2 = await size('reports');
  check('changed answers move the chart both ways within 3 seconds', email2 < email1 && reports2 > reports1 && moved <= 3000, `email ${email1}->${email2}px, reports ${reports1}->${reports2}px in ${moved} ms`);
  check('the KPI strip counts the 15 changed answers', (await slide.locator('[data-skpis]').textContent()).includes('15changed their answer'));

  for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(vp); await page.waitForTimeout(700);
    const fit = await slide.evaluate((s) => {
      const c = s.querySelector('[data-wchart]').getBoundingClientRect();
      const out = [...s.querySelectorAll('.w')].filter((w) => { const r = w.getBoundingClientRect(); return r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1 || w.scrollWidth > w.clientWidth + 1; }).map((w) => w.getAttribute('data-w'));
      const last = s.querySelector('.pctrl').getBoundingClientRect();
      return { out, docW: document.documentElement.scrollWidth, winW: innerWidth, ctrlBottom: last.bottom, winH: innerHeight };
    });
    check(`no word overflows the chart at ${vp.width}x${vp.height}`, fit.out.length === 0, fit.out.join(', '));
    check(`no sideways scroll and the buttons stay on screen at ${vp.width}x${vp.height}`, fit.docW <= fit.winW && fit.ctrlBottom <= fit.winH, `doc ${fit.docW}/${fit.winW}, buttons end ${Math.round(fit.ctrlBottom)}/${fit.winH}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);

  const before = sent.length;
  await slide.locator('[data-sact="prompt"]').click();
  await page.waitForTimeout(600);
  const locked = sent.slice(before).find((b) => b.slide_index === SURVEY_AT);
  check('Build the prompt closes answers first (a locked broadcast)', locked && locked.question.theater.state === 'locked');
  const promptText = await slide.locator('[data-sptext]').textContent();
  const onScreen = new Set(await slide.locator('.w').evaluateAll((els) => els.map((e) => e.getAttribute('data-w'))));
  const inPrompt = [...promptText.matchAll(/^- (.+) \((\d+)\)$/gm)].map((m) => m[1]);
  check('the prompt names only the words on screen, all of them', inPrompt.length === onScreen.size && inPrompt.every((w) => onScreen.has(w)), `${inPrompt.length} in prompt, ${onScreen.size} on screen`);
  check('the prompt carries the question and the slide ask', promptText.includes(Q) && promptText.includes('Pick the one we should automate first.'));
  const href = await slide.locator('[data-sclaude]').getAttribute('href');
  check('Open in Claude carries the same prompt', href && href.startsWith('https://claude.ai/new?q=') && decodeURIComponent(href.slice('https://claude.ai/new?q='.length)) === promptText);
  check('Reopen is offered once answers are closed', await slide.locator('[data-act="reopen"]').isVisible());
  const fitP = await slide.evaluate((s) => ({ b: s.querySelector('[data-sprompt]').getBoundingClientRect().bottom, h: innerHeight }));
  check('the prompt card stays on screen', fitP.b <= fitP.h, `${Math.round(fitP.b)}/${fitP.h}`);
  await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(700);
  const fitS = await slide.evaluate((s) => ({ b: s.querySelector('[data-sprompt]').getBoundingClientRect().bottom, h: innerHeight, w: document.documentElement.scrollWidth, iw: innerWidth }));
  check('the prompt card stays on screen at 1280x720', fitS.b <= fitS.h && fitS.w <= fitS.iw, `${Math.round(fitS.b)}/${fitS.h}`);
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);

  if (popup) {
    await popup.waitForTimeout(1200);
    const pv = await popup.locator('#pv').textContent();
    check('the presenter window shows the survey box with the top answers', pv.includes('Class survey') && pv.includes('50 of 50') && pv.includes('reports'));
  } else check('the presenter window opened', false);
  check('the chart is read while the survey slide is up', surveyReads >= 2, `${surveyReads} reads`);
  await page.keyboard.press('ArrowRight'); const reads = surveyReads; await page.waitForTimeout(3000);
  check('leaving the slide stops reading the survey', surveyReads === reads);
  check('no script errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
