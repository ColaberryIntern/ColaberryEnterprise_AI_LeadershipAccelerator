import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AdminFlyerJobsPage from '../AdminFlyerJobsPage';
import { createFlyerJob, getFlyerJob, listFlyerJobs } from '../../../services/flyerJobApi';
import { PRINTING_CLASS, printHandoff } from '../flyerJobs/HandoffSheet';

// No @testing-library in this repo: react-dom/client + act, as AdminCardPerformancePage.test.tsx does.
jest.mock('../../../services/flyerJobApi', () => ({
  ...jest.requireActual('../../../services/flyerJobApi'),
  listFlyerJobs: jest.fn(), createFlyerJob: jest.fn(), getFlyerJob: jest.fn(), purgeExpiredPhotos: jest.fn(),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JOB = { id: '0f1e0000-0000-4000-8000-00000000a001', name: 'Round 1', status: 'open', paid_at: null, created_at: '2027-01-02T15:00:00.000Z',
  pickup: { store: 'Test print shop', address: '1 Sample St', order_ref: null, notes: null } };
const CARDS = Array.from({ length: 30 }, (_v, i) => ({ source_name: `Flyer P${String(i + 1).padStart(2, '0')} - Test board`, code: `c${String(i + 1).padStart(5, '0')}` }));
const CREATED = { job: JOB, link: `https://example.test/flyer/${'A'.repeat(43)}`, qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', cards: 30, card_list: CARDS };

let container: HTMLDivElement;
let root: Root;
async function flush() { await act(async () => { await Promise.resolve(); }); await act(async () => { await Promise.resolve(); }); }
async function renderPage(url = '/admin/flyer-jobs') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><AdminFlyerJobsPage /></MemoryRouter>); });
  await flush();
}
const text = () => container.textContent ?? '';
const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
async function type(sel: string, value: string) {
  const el = container.querySelector(sel) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
afterEach(() => { act(() => { root.unmount(); }); container.remove(); jest.clearAllMocks(); });

describe('AdminFlyerJobsPage', () => {
  it('lists jobs with "X of N" progress', async () => {
    (listFlyerJobs as jest.Mock).mockResolvedValue([{ ...JOB, total: 30, verified: 7, skipped: 1 }]);
    await renderPage();
    expect(text()).toContain('Round 1');
    expect(text()).toContain('7 of 30, 1 skipped');
  });

  it('creating a 30-card job shows the handoff sheet once: QR, pickup, every card with a checkbox, and Print', async () => {
    (listFlyerJobs as jest.Mock).mockResolvedValue([]);
    (createFlyerJob as jest.Mock).mockResolvedValue(CREATED);
    await renderPage();
    await type('#fj-name', 'Round 1');
    await act(async () => { (container.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(createFlyerJob).toHaveBeenCalledWith(expect.objectContaining({ name: 'Round 1', slug_prefix: 'flyer-p' }));
    const sheet = container.querySelector('.fjh-sheet') as HTMLElement;
    expect(sheet.querySelector('img.fjh-qr')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(sheet.querySelectorAll('tbody tr')).toHaveLength(30);
    expect(sheet.querySelectorAll('.fjh-box')).toHaveLength(30);
    expect(sheet.textContent).toContain('Test print shop');
    expect(sheet.textContent).toContain('Flyer P30 - Test board');
    expect((container.querySelector('input[aria-label="Tasker link"]') as HTMLInputElement).value).toBe(CREATED.link);
    // The print copy lives directly under <body>, so printing shows only the sheet.
    expect(document.body.querySelector(':scope > .fjh-print-root .fjh-sheet')).not.toBeNull();
    await act(async () => { button('Done').click(); });
    await flush();
    expect(container.querySelector('.fjh-sheet')).toBeNull();
    expect(document.body.querySelector('.fjh-print-root')).toBeNull();
  });

  it('printHandoff marks the body only for the print', () => {
    const listeners: Record<string, () => void> = {};
    const win = { document, print: jest.fn(() => expect(document.body.classList.contains(PRINTING_CLASS)).toBe(true)),
      addEventListener: (k: string, f: () => void) => { listeners[k] = f; }, removeEventListener: jest.fn() } as unknown as Window;
    printHandoff(win);
    expect(win.print).toHaveBeenCalled();
    listeners.afterprint();
    expect(document.body.classList.contains(PRINTING_CLASS)).toBe(false);
  });

  it('?job=<id> opens the job view with progress, pins and drops', async () => {
    (getFlyerJob as jest.Mock).mockResolvedValue({
      job: JOB, progress: { verified: 1, skipped: 0, total: 30 }, box: { minLat: 32.55, maxLat: 33.4, minLng: -97.55, maxLng: -96.4 },
      cards: [{ card_id: '0f1e0000-0000-4000-8000-00000000c001', source_id: '0f1e0000-0000-4000-8000-00000000d001', source_name: 'Flyer P01', code: 'c00001', state: 'verified' }],
      drops: [{ id: '0f1e0000-0000-4000-8000-00000000b001', card_id: '0f1e0000-0000-4000-8000-00000000c001', source_name: 'Flyer P01', code: 'c00001', outcome: 'verified',
        lat: 32.9, lng: -96.8, accuracy_m: 8, place_type: 'library', reject_reason: null, skip_reason: null, has_photo: true, created_at: '2027-01-02T16:00:00.000Z' }],
    });
    await renderPage(`/admin/flyer-jobs?job=${JOB.id}`);
    expect(getFlyerJob).toHaveBeenCalledWith(JOB.id);
    expect(text()).toContain('1 of 30 placed');
    const link = container.querySelector('svg a') as SVGAElement;
    expect(link.getAttribute('href')).toBe('https://www.openstreetmap.org/?mlat=32.90000&mlon=-96.80000#map=17/32.90000/-96.80000');
    expect(text()).toContain('Library');
    expect(text()).toContain('Show photo');
  });
});
