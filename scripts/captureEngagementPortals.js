/**
 * EV1.4: open each test Enterprise Client's portal through the admin "View as" link (read only) and capture what the
 * client sees: the menu and Home for all three, the builds screen for Guide, and the server's answer when a Train
 * client asks for a screen outside its plan. Links are read from a file (they carry a session token) and never printed.
 *
 *   node scripts/captureEngagementPortals.js <viewas.json> [outDir]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createSafeContext, safeScreenshot, safeCrop } = require('./captureHelpers');

const links = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const OUT = process.argv[3] || path.join(__dirname, '..', 'docs', 'screenshots', `${new Date().toISOString().slice(0, 10)}-engagement-portals`);
const BASE = 'https://enterprise.colaberry.ai';

async function open(browser, key) {
  const ctx = await createSafeContext(browser, { token: null, viewport: { width: 1280, height: 1500 } });
  const page = await ctx.newPage();
  await page.goto(links[key], { waitUntil: 'networkidle', timeout: 60000 });
  if (!/\/ai-project/.test(page.url())) await page.goto(`${BASE}/ai-project`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('[data-testid="client-portal-nav"]', { timeout: 30000 });
  await page.getByRole('button', { name: 'Allow' }).click({ timeout: 2000 }).catch(() => undefined);
  return { ctx, page };
}

const navLabels = (page) => page.$$eval('[data-testid="client-portal-nav"] a', (as) => as.map((a) => a.textContent.trim()));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge' });
  const report = {};
  for (const key of ['build', 'guide', 'train']) {
    const { ctx, page } = await open(browser, key);
    await page.waitForSelector('[data-testid="client-home"]', { timeout: 30000 });
    await page.waitForTimeout(800);
    const r = { nav: await navLabels(page), engagement: await page.getAttribute('[data-testid="client-home"]', 'data-engagement'),
      promise: await page.textContent('[data-testid="home-promise"]').catch(() => null),
      stageCard: Boolean(await page.$('[data-testid="card-stage"]')), demoCard: Boolean(await page.$('[data-testid="card-demo"]')) };
    await safeScreenshot(page, `${OUT}/home-${key}.png`);
    await safeCrop(page, '[data-testid="client-portal-nav"]', `${OUT}/nav-${key}.png`, { padding: 8 });
    if (key === 'guide') {
      await page.goto(`${BASE}/ai-project/builds`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForSelector('[data-testid="client-builds"]', { timeout: 30000 });
      await page.waitForTimeout(500);
      r.builds = await page.$$eval('[data-testid="team-build"] h2', (hs) => hs.map((h) => h.textContent.trim()));
      await safeScreenshot(page, `${OUT}/builds-guide.png`);
    }
    if (key === 'train') {
      await page.goto(`${BASE}/ai-project/project`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForSelector('[data-testid="client-home"]', { timeout: 30000 });
      r.projectUrlFallsBackToHome = true;
      r.serverProjectStatus = await page.evaluate(async () => {
        const t = localStorage.getItem('participant_token');
        return (await fetch('/api/portal/client/project', { headers: t ? { Authorization: `Bearer ${t}` } : {} })).status;
      });
      await page.goto(`${BASE}/ai-project/training`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(1500);
      await safeScreenshot(page, `${OUT}/training-train.png`);
    }
    report[key] = r;
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
