/**
 * EV1.4: screenshot the live /demo-pilot form filled in three ways (Build, Guide, Train), one per test Enterprise
 * Client, so the engagement each answer produces can be shown side by side. Read only: the form is filled and
 * captured, never submitted. Output: docs/screenshots/<date>-engagement-forms/.
 *
 *   node scripts/captureEngagementForms.js [--base https://enterprise.colaberry.ai]
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { createSafeContext, safeCrop, safeScreenshot } = require('./captureHelpers');

const argBase = process.argv.indexOf('--base');
const BASE = argBase > -1 ? process.argv[argBase + 1] : 'https://enterprise.colaberry.ai';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots', `${new Date().toISOString().slice(0, 10)}-engagement-forms`);

const ACCOUNTS = [
  { key: 'build', name: 'Pat Sullivan (Test)', email: 'ali+middlesex@colaberry.com', company: 'Middlesex Glass', role: 'Operations Manager', department: 'Operations',
    process: 'Job costing and pay applications are rebuilt by hand in spreadsheets every month. We want Colaberry to build the AI that does it.', people: '4', hours: '20' },
  { key: 'guide', name: 'Jordan Ellis (Test)', email: 'ali+harborview@colaberry.com', company: 'Harborview Logistics (Test)', role: 'VP Operations', department: 'Operations',
    process: 'Our dispatch and billing teams want to build their own AI tools for load matching and invoice exceptions, with expert guidance.', people: '40', hours: '60' },
  { key: 'train', name: 'Morgan Reyes (Test)', email: 'ali+cedarridge@colaberry.com', company: 'Cedar Ridge Health Partners (Test)', role: 'Director of Learning', department: '',
    process: 'We want our managers and analysts trained to use AI safely and well in their daily work.', people: '25', hours: '' },
];

async function fill(page, a) {
  await page.goto(`${BASE}/demo-pilot`, { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForSelector('#dp-name', { timeout: 20000 });
  await page.fill('#dp-name', a.name);
  await page.fill('#dp-email', a.email);
  await page.fill('#dp-company', a.company);
  await page.fill('#dp-role', a.role);
  await page.fill('#dp-phone', '214-555-0100');
  await page.check(`#dp-service-${a.key}`);
  if (a.department) await page.selectOption('#dp-dept', { label: a.department }).catch(() => undefined);
  await page.fill('#dp-process', a.process);
  if (a.people) await page.fill('#dp-people', a.people).catch(() => undefined);
  if (a.hours) await page.fill('#dp-hours', a.hours).catch(() => undefined);
  await page.check('#dp-consent');
  // The cookie banner and the sticky site header would sit on top of the form in the capture.
  await page.getByRole('button', { name: 'Allow' }).click({ timeout: 3000 }).catch(() => undefined);
  await page.addStyleTag({ content: 'header, nav, [class*=cookie], [class*=consent-banner] { visibility: hidden !important; }' });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge' });
  const ctx = await createSafeContext(browser, { token: null, viewport: { width: 1280, height: 2600 } });
  const page = await ctx.newPage();
  const files = [];
  for (const a of ACCOUNTS) {
    await fill(page, a);
    const form = `${OUT}/form-${a.key}.png`;
    await safeCrop(page, 'form.cbv2-fcard5', form, { padding: 8 });
    await page.locator('fieldset.cbv2-field5--set').scrollIntoViewIfNeeded();
    const chip = `${OUT}/service-${a.key}.png`;
    await safeCrop(page, 'fieldset.cbv2-field5--set', chip, { padding: 12 });
    files.push(form, chip);
    console.log('captured', a.key);
  }
  await page.goto(`${BASE}/demo-pilot`, { waitUntil: 'networkidle', timeout: 45000 });
  await safeScreenshot(page, `${OUT}/page-top.png`);
  files.push(`${OUT}/page-top.png`);
  await browser.close();
  console.log(JSON.stringify({ out: OUT, files: files.map((f) => path.basename(f)) }));
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
