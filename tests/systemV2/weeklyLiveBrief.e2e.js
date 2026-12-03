/**
 * weeklyLiveBrief.e2e.js: browser proof of the brief layout fixes (Basecamp WL9.5).
 *
 *     PW_CHANNEL=msedge node tests/systemV2/weeklyLiveBrief.e2e.js
 *
 * Renders Jackie's brief with the real renderer (sample copy, plus a 16-letter big word, the longest the
 * schema allows), serves Ali's four photos from frontend/public, and measures it in a real browser:
 *   - at 390px (a phone) nothing scrolls sideways and each thumbnail is one full-width column;
 *   - at the PDF's layout width (Letter minus margins, divided by PDF_OPTIONS.scale) and at the old squeezed
 *     width (scale 1, about 756px), in print media, every thumbnail's text stays inside its frame, the big
 *     word does not overflow, and the red accent stays on one line;
 *   - every thumbnail carries the class title;
 *   - page.pdf with PDF_OPTIONS produces a PDF.
 * Every request is intercepted. Exit 1 on any failure.
 */
const fs = require('fs');
const path = require('path');
require(process.env.TS_NODE_PATH || 'ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const PW = require(process.env.PW_PATH || 'playwright');

const backend = path.join(__dirname, '..', '..', 'backend', 'src');
const { renderBrief } = require(path.join(backend, 'services/weeklyLive/brief/briefRender'));
const { classTimes, promotionSlots } = require(path.join(backend, 'services/weeklyLive/brief/briefCalendar'));
const { PDF_OPTIONS } = require(path.join(backend, 'services/weeklyLive/brief/briefSend'));
const { sampleCopy } = require(path.join(backend, 'services/weeklyLive/brief/__tests__/sampleCopy'));
const publicDir = path.join(__dirname, '..', '..', 'frontend', 'public');

const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const SITE = 'https://site.test';
const copy = sampleCopy();
copy.eventName = 'Your Reports Run Themselves';
copy.thumbnails[2].bigWord = 'AUTOMATIONSWORK!'; // 16 letters, the schema's longest
const html = renderBrief(copy, {
  title: copy.eventName, airLabel: 'Mon, Dec 7, 2026', times: classTimes('2026-12-07'), episodeLabel: 'Week 8', zoomLink: 'https://colaberry.zoom.us/j/8563379136',
  nextLabel: 'Monday, December 14', siteUrl: SITE, slots: promotionSlots('2026-12-01', '2026-12-07'), generatedFor: 'December 7, 2026',
});

/** Every thumbnail: text inside the frame, big word not overflowing, accent on one line, class title present. */
const measureThumbs = () => [...document.querySelectorAll('.frame')].map((f) => {
  const fr = f.getBoundingClientRect();
  const out = [...f.querySelectorAll('.txt *')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && (r.right > fr.right + 0.5 || r.bottom > fr.bottom + 0.5 || r.left < fr.left - 0.5);
  }).length;
  const big = f.querySelector('.big'); const hl = f.querySelector('.hl');
  return {
    w: Math.round(fr.width), out,
    bigOver: big.scrollWidth > big.clientWidth + 1,
    accentLines: hl ? hl.getClientRects().length : 1,
    title: f.querySelector('.title').textContent,
  };
});

(async () => {
  const browser = await PW.chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin === SITE && u.pathname.startsWith('/weekly-live/')) {
      return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(path.join(publicDir, u.pathname)) });
    }
    return route.fulfill({ status: 404, body: '' });
  });

  // Phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(html, { waitUntil: 'load' });
  const phone = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, cols: getComputedStyle(document.querySelector('.thumbs')).gridTemplateColumns.split(' ').length }));
  check('390px phone: no sideways scroll', phone.sw <= phone.iw, `${phone.sw} of ${phone.iw}px`);
  check('390px phone: thumbnails in one column', phone.cols === 1);
  const pt = await page.evaluate(measureThumbs);
  check('390px phone: every thumbnail fits its frame', pt.every((t) => t.out === 0 && !t.bigOver), JSON.stringify(pt.map((t) => [t.w, t.out, t.bigOver])));

  // Print layouts: the PDF's real layout width, and the old scale-1 width.
  const contentPx = 8.5 * 96 - 2 * (8 / 25.4) * 96;
  await page.emulateMedia({ media: 'print' });
  for (const [label, width] of [['PDF layout', Math.round(contentPx / PDF_OPTIONS.scale)], ['old scale-1 layout', Math.round(contentPx)]]) {
    await page.setViewportSize({ width, height: 1400 });
    await page.waitForTimeout(150);
    const t = await page.evaluate(measureThumbs);
    check(`${label} (${width}px): four thumbnails, text inside every frame`, t.length === 4 && t.every((x) => x.out === 0), JSON.stringify(t.map((x) => [x.w, x.out])));
    check(`${label}: no big word overflows, the 16-letter one included`, t.every((x) => !x.bigOver));
    check(`${label}: the red accent stays on one line`, t.every((x) => x.accentLines === 1), JSON.stringify(t.map((x) => x.accentLines)));
    check(`${label}: every thumbnail names the class`, t.every((x) => x.title === 'Your Reports Run Themselves'));
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`${label}: nothing wider than the page`, sw <= width, `${sw} of ${width}px`);
  }

  const pdf = await page.pdf({ ...PDF_OPTIONS, margin: { ...PDF_OPTIONS.margin } });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  check('page.pdf with PDF_OPTIONS renders the brief', pdf.length > 50_000 && pages >= 2, `${Math.round(pdf.length / 1024)} KB, ${pages} pages`);
  if (process.env.BRIEF_PDF_OUT) fs.writeFileSync(process.env.BRIEF_PDF_OUT, pdf);
  check('no script errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
