/**
 * boardBriefPdf: one HTML Brief to a Letter PDF with the backend image's Playwright chromium (installed in the final
 * Dockerfile stage). Bounded: PDF_TIMEOUT_MS for the whole render; the browser is always closed. Throws TimeoutError
 * or the browser's own error; the caller (boardBriefTicket) then posts the HTML alone. Same recipe as weeklyLive's brief.
 *
 * 2026-12-03 (Ali: "Make sure the Post Brief pdf actually post the score big at the top"): at scale 1 a Letter page lays
 * the Brief out about 756px wide, under the Brief page's own 760px narrow breakpoint, which hides the score gauge and
 * stacks everything (4 pages). The PDF is scaled so the page lays out at its full 1000px width, as the Brief button
 * shows it: the score gauge sits big in the top card (2 pages).
 */
const PDF_TIMEOUT_MS = 30_000;

/** Letter, 8mm side margins, scaled to lay the page out at least BRIEF_LAYOUT_PX wide (see the note above). */
export const BRIEF_LAYOUT_PX = 1040; // the Brief's 1000px max width plus its 20px side padding
export const BRIEF_PDF_OPTIONS = {
  format: 'Letter' as const,
  printBackground: true,
  scale: 0.72,
  margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
};

/** Keeps a card, the top card or a score tile from being cut across two pages. The Brief's CSP allows inline styles. */
const NO_SPLIT = '.hero,.c,.kpi,.sub2,.gap,.tl li{break-inside:avoid}';

export async function renderBriefPdf(html: string): Promise<Buffer> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      const page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
      // The Brief is self-contained (its own CSP is default-src 'none'): refuse every request so a page can never reach
      // anything from inside the backend. data: URIs are not requests.
      await page.route('**/*', (route) => route.abort());
      await page.emulateMedia({ media: 'screen' }); // as the Brief button shows it
      await page.setContent(html, { waitUntil: 'load', timeout: PDF_TIMEOUT_MS });
      await page.waitForTimeout(300); // the page draws its charts from its own script
      await page.addStyleTag({ content: NO_SPLIT });
      return Buffer.from(await page.pdf(BRIEF_PDF_OPTIONS));
    })();
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('The Brief PDF took too long to render.'), { name: 'TimeoutError' })), PDF_TIMEOUT_MS);
    });
    return await Promise.race([work, limit]);
  } finally {
    if (timer) clearTimeout(timer);
    await browser.close().catch(() => undefined); // a close failure is not the render's failure
  }
}
