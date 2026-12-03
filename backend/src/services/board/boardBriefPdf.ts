/**
 * boardBriefPdf: one HTML Brief to a Letter PDF with the backend image's Playwright chromium (installed in the final
 * Dockerfile stage). Bounded: PDF_TIMEOUT_MS for the whole render; the browser is always closed. Throws TimeoutError
 * or the browser's own error; the caller (boardBriefTicket) then posts the HTML alone. Same recipe as weeklyLive's brief.
 */
const PDF_TIMEOUT_MS = 30_000;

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
      return Buffer.from(await page.pdf({ format: 'Letter', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' } }));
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
