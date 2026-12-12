/**
 * BT1.1: ticket artifact PDFs. Every network request is refused, the visual is held to one page, and the browser is
 * always closed, even when the render fails.
 */
const route = jest.fn();
const pdf = jest.fn();
const close = jest.fn().mockResolvedValue(undefined);
const emulateMedia = jest.fn();
const evalAll = jest.fn();
jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(async () => ({
      newPage: async () => ({ route: (p: string, fn: (r: { abort: () => void }) => void) => route(p, fn), setContent: jest.fn(), pdf, emulateMedia, $$eval: evalAll }),
      close,
    })),
  },
}));

import { countPdfPages, renderTicketPdf } from '../ticketPdf';

const pages = (n: number) => Buffer.from(`%PDF /Type /Pages /Count ${n} ` + '/Type /Page '.repeat(n), 'latin1');

beforeEach(() => jest.clearAllMocks());

it('counts pages, not the page tree', () => {
  expect(countPdfPages(pages(1))).toBe(1);
  expect(countPdfPages(pages(3))).toBe(3);
});

it('renders, refuses every network request, and closes the browser', async () => {
  pdf.mockResolvedValue(pages(1));
  const out = await renderTicketPdf('<p>x</p>', { maxPages: 1 });
  expect(countPdfPages(out)).toBe(1);
  expect(route).toHaveBeenCalledWith('**/*', expect.any(Function));
  const abort = jest.fn();
  route.mock.calls[0][1]({ abort });
  expect(abort).toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
});

it('a visual longer than one page is refused (TooManyPages) and the browser still closes', async () => {
  pdf.mockResolvedValue(pages(2));
  await expect(renderTicketPdf('<p>x</p>', { maxPages: 1 })).rejects.toMatchObject({ error_class: 'TooManyPages' });
  expect(close).toHaveBeenCalled();
});

it('a document has no page cap', async () => {
  pdf.mockResolvedValue(pages(4));
  expect(countPdfPages(await renderTicketPdf('<p>x</p>'))).toBe(4);
});

it('the default page is Letter with 10 mm margins (every existing caller)', async () => {
  pdf.mockResolvedValue(pages(1));
  await renderTicketPdf('<p>x</p>');
  expect(pdf).toHaveBeenCalledWith(expect.objectContaining({ format: 'Letter', margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' }, printBackground: true }));
  expect(pdf.mock.calls[0][0]).not.toHaveProperty('width');
});

it('size (BE3.5) renders a fixed page with no margin and no Letter format', async () => {
  pdf.mockResolvedValue(pages(6));
  await renderTicketPdf('<p>x</p>', { size: { width: '1080px', height: '1350px' } });
  const opts = pdf.mock.calls[0][0];
  expect(opts).toMatchObject({ width: '1080px', height: '1350px', margin: { top: '0', bottom: '0', left: '0', right: '0' }, printBackground: true });
  expect(opts).not.toHaveProperty('format');
});

it('refuseOverflow: measures in print layout first and refuses, naming each overflowing element, with no PDF made', async () => {
  evalAll.mockResolvedValue(['Step 2 (Split) tasks']);
  await expect(renderTicketPdf('<p>x</p>', { refuseOverflow: '.slide' })).rejects.toMatchObject({ error_class: 'Overflow', overflowing: ['Step 2 (Split) tasks'] });
  expect(emulateMedia).toHaveBeenCalledWith({ media: 'print' });
  expect(evalAll).toHaveBeenCalledWith('.slide', expect.any(Function));
  expect(pdf).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
});

it('refuseOverflow: nothing overflowing prints as usual; without the option nothing is measured', async () => {
  evalAll.mockResolvedValue([]);
  pdf.mockResolvedValue(pages(2));
  expect(countPdfPages(await renderTicketPdf('<p>x</p>', { refuseOverflow: '.slide' }))).toBe(2);
  evalAll.mockClear(); emulateMedia.mockClear();
  await renderTicketPdf('<p>x</p>');
  expect(evalAll).not.toHaveBeenCalled();
  expect(emulateMedia).not.toHaveBeenCalled();
});
