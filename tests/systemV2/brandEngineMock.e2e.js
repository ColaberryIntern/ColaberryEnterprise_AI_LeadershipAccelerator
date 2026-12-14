/**
 * BE0.2: the R0 clickable mock holds at phone and SYNAPSE widths.
 * Run: node tests/systemV2/brandEngineMock.e2e.js   (uses Playwright with the msedge channel)
 * Set PLAYWRIGHT_MODULE to a playwright install path when this checkout has none (worktrees link node_modules).
 * Exit 0 when every width has no sideways scroll, every tab shows only itself, the post actions change
 * the status, the placeholder post cannot be approved, and the page throws no errors. Exit 1 otherwise.
 */
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const MOCK = 'file:///' + path.resolve(__dirname, '../../docs/brand-content-engine/R0_MOCK.html').replace(/\\/g, '/');
const WIDTHS = [240, 300, 390, 520, 1280];
const TABS = ['today', 'week', 'ideas', 'videos', 'results'];

async function checkWidth(browser, width) {
  const problems = [];
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(MOCK);
  for (const tab of TABS) {
    await page.click(`nav button[data-v="${tab}"]`);
    const shown = await page.$$eval('.view.on', (els) => els.map((e) => e.id));
    if (shown.length !== 1 || shown[0] !== tab) problems.push(`${width}px: tab ${tab} shows ${shown.join(',')}`);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (sw !== cw) problems.push(`${width}px: tab ${tab} scrolls sideways (${sw} > ${cw})`);
  }
  await page.click('nav button[data-v="today"]');
  for (const [action, expected] of [['approve', 'Approved'], ['edit', 'Editing'], ['skip', 'Skipped']]) {
    await page.click(`#p1 [data-a="${action}"]`);
    const label = await page.textContent('#p1 [data-s]');
    if (!label.startsWith(expected)) problems.push(`${width}px: ${action} shows "${label}"`);
  }
  if (!(await page.isDisabled('#p2 .ap'))) problems.push(`${width}px: the placeholder post can be approved`);
  if (!(await page.isVisible('.sample'))) problems.push(`${width}px: SAMPLE badge missing`);
  if (errors.length) problems.push(`${width}px: page errors ${errors.join('; ')}`);
  await page.close();
  return problems;
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const problems = [];
  for (const w of WIDTHS) problems.push(...(await checkWidth(browser, w)));
  await browser.close();
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`brandEngineMock: ${WIDTHS.length} widths x ${TABS.length} tabs, no overflow, actions and placeholder guard OK`);
})().catch((e) => {
  console.error('brandEngineMock failed to run:', e.message);
  process.exit(1);
});
