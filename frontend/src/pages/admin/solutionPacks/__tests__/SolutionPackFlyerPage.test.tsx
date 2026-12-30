const mockGetFlyers = jest.fn();
jest.mock('../../../../services/solutionPackApi', () => ({
  getFlyers: (...a: unknown[]) => mockGetFlyers(...a),
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SolutionPackFlyerPage, { pairs } from '../SolutionPackFlyerPage';

/** SP1.4: the print sheet renders one flyer per code, each with its own QR URL, two per letter page. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flyerCopy = {
  kicker: 'Example kicker', headline: 'Example headline', steps: ['One', 'Two', 'Three'], what_you_get: ['A', 'B'],
  price_line: '', fine_print: 'Example fine print', qr_cta: 'Scan to try it with your business name', footer: 'Example footer',
};
const sheet = (n: number, status = 'live') => ({
  pack: { slug: 'insurance', status, flyer: flyerCopy },
  identity: { name: 'Ali Muwwakkil', initials: 'AM', portrait_url: null },
  flyers: Array.from({ length: n }, (_, i) => ({
    code: `c${i}x`, label: `INS0${i + 1} Example Agency`, area: 'Sampletown',
    url: `https://enterprise.colaberry.ai/solutions/insurance?s=c${i}x`, qr_data_uri: `data:image/svg+xml;base64,QR${i}`,
  })),
  unknown_codes: [],
});

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); mockGetFlyers.mockReset(); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(url = '/admin/card-performance/packs/insurance/flyer') {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/admin/card-performance/packs/:slug/flyer" element={<SolutionPackFlyerPage />} /></Routes></MemoryRouter>);
  });
}

describe('SolutionPackFlyerPage', () => {
  it('renders N flyers with distinct QR URLs, two per sheet', async () => {
    mockGetFlyers.mockResolvedValue(sheet(3));
    await render();
    const flyers = container.querySelectorAll('.spf-flyer');
    expect(flyers).toHaveLength(3);
    expect(container.querySelectorAll('.spf-sheet')).toHaveLength(2);
    const alts = [...container.querySelectorAll('.spf-qr img')].map((i) => i.getAttribute('alt'));
    expect(new Set(alts).size).toBe(3);
    expect(container.textContent).toContain('Scan to try it with your business name');
    expect(container.querySelector('.spf-price')).toBeNull();
    expect(container.querySelector('.spf-initials')?.textContent).toBe('AM');
    expect(container.textContent).not.toMatch(/\u2014|\bfree\b/i);
  });

  it('passes the codes query through and warns on a draft', async () => {
    mockGetFlyers.mockResolvedValue(sheet(1, 'draft'));
    await render('/admin/card-performance/packs/insurance/flyer?codes=c0x');
    expect(mockGetFlyers).toHaveBeenCalledWith('insurance', 'c0x');
    expect(container.textContent).toMatch(/draft/);
  });

  it('a missing pack says so', async () => {
    mockGetFlyers.mockRejectedValue({ response: { status: 404 } });
    await render();
    expect(container.textContent).toContain('No pack with that slug.');
  });

  it('pairs splits into twos', () => {
    expect(pairs([1, 2, 3])).toEqual([[1, 2], [3]]);
    expect(pairs([])).toEqual([]);
  });
});
