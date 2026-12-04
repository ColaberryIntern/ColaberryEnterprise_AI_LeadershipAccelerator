/**
 * ticketPdf: render a ticket artifact page (self-contained HTML) to a Letter PDF, so backend services can attach the
 * two visual PDFs the close rule needs (BT1.1). Same recipe as board/boardBriefPdf.ts: the backend image's Playwright
 * chromium, EVERY network request refused (a page can never reach anything from inside the backend), one bounded
 * timeout for the whole render, and the browser always closed.
 *
 * `maxPages` enforces the one-page visual: a render longer than that throws TicketPdfError('TooManyPages').
 * Failure modes: TimeoutError (30 s), TooManyPages, or the browser's own launch error. Callers leave the to-do open.
 */
const PDF_TIMEOUT_MS = 30_000;

export class TicketPdfError extends Error {
  constructor(public error_class: 'TimeoutError' | 'TooManyPages', message: string) {
    super(message);
    this.name = error_class;
  }
}

/** Pages in a PDF: one "/Type /Page" object per page ("/Type /Pages" is the tree root, not a page). */
export function countPdfPages(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) || []).length;
}

export async function renderTicketPdf(html: string, opts: { maxPages?: number } = {}): Promise<Buffer> {
  const { chromium } = await import('playwright');
  // ARTIFACT_CHROMIUM: a local browser for dev machines where Playwright's own chromium is not downloaded (the
  // closeout.js convention). Unset in production, where the image's chromium is used.
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.ARTIFACT_CHROMIUM ? { executablePath: process.env.ARTIFACT_CHROMIUM } : {}),
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      const page = await browser.newPage({ viewport: { width: 1000, height: 1300 } });
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html, { waitUntil: 'load', timeout: PDF_TIMEOUT_MS });
      return Buffer.from(await page.pdf({ format: 'Letter', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } }));
    })();
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TicketPdfError('TimeoutError', 'The ticket PDF took too long to render.')), PDF_TIMEOUT_MS);
    });
    const pdf = await Promise.race([work, limit]);
    if (opts.maxPages && countPdfPages(pdf) > opts.maxPages) {
      throw new TicketPdfError('TooManyPages', `The visual must fit on ${opts.maxPages} page(s); it rendered ${countPdfPages(pdf)}.`);
    }
    return pdf;
  } finally {
    if (timer) clearTimeout(timer);
    await browser.close().catch(() => undefined); // a close failure is not the render's failure
  }
}
