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
  constructor(public error_class: 'TimeoutError' | 'TooManyPages' | 'Overflow', message: string, public readonly overflowing: string[] = []) {
    super(message);
    this.name = error_class;
  }
}

/** Pages in a PDF: one "/Type /Page" object per page ("/Type /Pages" is the tree root, not a page). */
export function countPdfPages(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) || []).length;
}

/**
 * `size` (BE3.5): a fixed page size with no margin, e.g. LinkedIn carousel slides at 1080 x 1350 px. Omitted, the
 * render is the Letter page with 10 mm margins every existing caller gets.
 *
 * `refuseOverflow` (BE3.5): a CSS selector. Before the PDF is made, in print layout, every matching element is measured;
 * if any holds more than it shows (content hidden by overflow:hidden), the render throws TicketPdfError('Overflow') with
 * each one's data-fit label (or its index), instead of printing a page with text silently cut off.
 */
export async function renderTicketPdf(html: string, opts: { maxPages?: number; size?: { width: string; height: string }; refuseOverflow?: string } = {}): Promise<Buffer> {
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
      if (opts.refuseOverflow) {
        await page.emulateMedia({ media: 'print' });
        const over = await page.$$eval(opts.refuseOverflow, (els) => els
          .map((e, i) => (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1 ? e.getAttribute('data-fit') || String(i) : ''))
          .filter((label) => label !== ''));
        if (over.length) throw new TicketPdfError('Overflow', `${over.length} element(s) hold more than fits: ${over.join(', ')}.`, over);
      }
      const layout = opts.size
        ? { width: opts.size.width, height: opts.size.height, margin: { top: '0', bottom: '0', left: '0', right: '0' } }
        : { format: 'Letter' as const, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } };
      return Buffer.from(await page.pdf({ ...layout, printBackground: true }));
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
