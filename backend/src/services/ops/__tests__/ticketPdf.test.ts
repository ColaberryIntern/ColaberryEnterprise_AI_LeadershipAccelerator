/**
 * BT1.1: ticket artifact PDFs. Every network request is refused, the visual is held to one page, and the browser is
 * always closed, even when the render fails.
 */
const route = jest.fn();
const pdf = jest.fn();
const close = jest.fn().mockResolvedValue(undefined);
jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(async () => ({
      newPage: async () => ({ route: (p: string, fn: (r: { abort: () => void }) => void) => route(p, fn), setContent: jest.fn(), pdf }),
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
