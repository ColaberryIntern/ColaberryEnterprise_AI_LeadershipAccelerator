/**
 * Screenshot the /demo-pilot steps after the form, for each engagement (2026-12-05), against a LOCAL dev server with the
 * intake API answered in the browser (no production call, nothing booked or sent).
 *
 *   PORT=3311 react-scripts start   (in frontend/), then:
 *   node scripts/captureIntakeSteps.js [--base http://localhost:3311] [--out docs/screenshots/<date>-intake-steps]
 *
 * Each shot is the intake area only, downscaled by captureHelpers' safe-width rules.
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://localhost:3311');
const OUT = arg('--out', path.join(__dirname, '..', 'docs', 'screenshots', `${new Date().toISOString().slice(0, 10)}-intake-steps`));
const TOKEN = '11111111-2222-4333-8444-555555555555';

const day = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
const SLOTS = {
  earliest: day(2, 0), timezone: 'America/Chicago',
  dates: [2, 3, 4].map((n) => ({ date: day(n, 9).slice(0, 10), slots: [10, 11, 14, 15].map((h) => ({ start: day(n, h), end: day(n, h) })) })),
};
const BASE_STATUS = {
  status: 'form', interviewed: false, call: 'none', callAvailable: true, company: 'Middlesex Glass', peopleCount: 4, hoursPerWeek: 20,
  interviewMode: null, interviewScheduledFor: null, interviewVia: null, meeting: null, earliestMeeting: day(2, 0), files: [],
};
const FIRST = { build: { kind: 'interview', minutes: 10, required: true }, guide: { kind: 'interview', minutes: 7, required: true }, train: { kind: 'questionnaire', minutes: 3, required: false } };

async function shoot(browser, name, engagement, steps) {
  let status = { ...BASE_STATUS, engagement, firstStep: FIRST[engagement], training: null, ...(engagement === 'guide' ? { company: 'Harborview Logistics', peopleCount: 40, hoursPerWeek: 60 } : {}), ...(engagement === 'train' ? { company: 'Cedar Ridge Health Partners', peopleCount: 25, hoursPerWeek: null } : {}) };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/api/enterprise/intake/**', async (route) => {
    const u = new URL(route.request().url());
    const m = route.request().method();
    const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.endsWith('/slots')) return json(SLOTS);
    if (u.pathname.endsWith('/interview-plan')) {
      const b = JSON.parse(route.request().postData() || '{}');
      status = { ...status, interviewMode: b.mode, interviewScheduledFor: b.at || null, interviewVia: b.via || 'chat' };
      return json({ mode: b.mode, at: b.at || null, via: b.via || 'chat' });
    }
    if (u.pathname.endsWith('/training-answers')) {
      const b = JSON.parse(route.request().postData() || '{}');
      status = { ...status, training: b.skip ? 'skipped' : 'answered' };
      return json({ state: status.training });
    }
    if (u.pathname.endsWith('/meeting')) {
      const b = JSON.parse(route.request().postData() || '{}');
      status = { ...status, meeting: { start: b.start, end: b.start, link: 'https://meet.google.com/x' } };
      return json({ status: 'booked', meeting: status.meeting });
    }
    if (u.pathname.endsWith('/turn')) return json({ done: false, message: 'Thanks. To start, how many people on your team would take part, and in which departments?' });
    if (m === 'GET') return json(status);
    return json({});
  });
  await page.goto(`${BASE}/demo-pilot?intake=${TOKEN}`, { waitUntil: 'networkidle' });
  // The cookie banner would sit on top of the form in the capture.
  await page.getByRole('button', { name: 'Allow' }).click({ timeout: 3000 }).catch(() => undefined);
  await page.addStyleTag({ content: 'header, nav, [class*=cookie], [class*=consent-banner] { visibility: hidden !important; }' });
  let n = 0;
  for (const s of steps) {
    if (s.do) await s.do(page);
    await page.waitForTimeout(400);
    const el = page.locator('[data-testid="demo-pilot-intake"]');
    const file = path.join(OUT, `${name}-${++n}-${s.label}.png`);
    await el.screenshot({ path: file });
    console.log('shot', path.basename(file));
  }
  await ctx.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge' });
  const click = (text) => async (p) => p.getByRole('button', { name: text }).first().click();
  try {
    await shoot(browser, 'build', 'build', [
      { label: 'choose', do: async (p) => p.locator('[data-testid="interview-topics"] summary').click() },
      { label: 'schedule-step1', do: click(/Schedule it/) },
      { label: 'schedule-step2-meeting', do: click('Next: book your meeting') },
      { label: 'done', do: async (p) => { await p.locator('[role="radio"]').first().click(); await p.getByRole('button', { name: /^Book / }).click(); } },
    ]);
    await shoot(browser, 'build-now', 'build', [
      { label: 'interview-starts', do: click(/Start now/) },
    ]);
    await shoot(browser, 'guide', 'guide', [
      { label: 'choose', do: async (p) => p.locator('[data-testid="interview-topics"] summary').click() },
    ]);
    await shoot(browser, 'train', 'train', [
      { label: 'questions' },
      { label: 'meeting-after-skip', do: click('Skip, I will cover it in the meeting') },
    ]);
  } finally { await browser.close(); }
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
