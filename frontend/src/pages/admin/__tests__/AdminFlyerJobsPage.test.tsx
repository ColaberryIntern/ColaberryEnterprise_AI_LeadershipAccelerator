import { webcrypto } from 'crypto';
import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AdminFlyerJobsPage from '../AdminFlyerJobsPage';
import { createFlyerJob, createOneClickJob, flyerPdfUrl, getFlyerJob, getFlyerOptions, listFlyerJobs, newJobLink, saveStops, updatePickup } from '../../../services/flyerJobApi';
import { PRINTING_CLASS, printHandoff } from '../flyerJobs/HandoffSheet';

// No @testing-library in this repo: react-dom/client + act, as AdminCardPerformancePage.test.tsx does.
jest.mock('../../../services/flyerJobApi', () => ({
  ...jest.requireActual('../../../services/flyerJobApi'),
  listFlyerJobs: jest.fn(), createFlyerJob: jest.fn(), getFlyerJob: jest.fn(), purgeExpiredPhotos: jest.fn(),
  createOneClickJob: jest.fn(), getFlyerOptions: jest.fn(), newJobLink: jest.fn(), flyerPdfUrl: jest.fn(), updatePickup: jest.fn(), saveStops: jest.fn(),
  getPickupCall: jest.fn(async () => ({ live_calls: false, blocked: 'Test calls are turned off on the server.', script: null, last_call: null })),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no crypto; every browser does.
Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });

const JOB = { id: '0f1e0000-0000-4000-8000-00000000a001', name: 'Round 1', status: 'open', paid_at: null, created_at: '2027-01-02T15:00:00.000Z', area: null, budget_cents: null,
  pickup: { name: null, store: 'Test print shop', address: '1 Sample St', order_ref: null, notes: null } };
const CARDS = Array.from({ length: 30 }, (_v, i) => ({ source_name: `Flyer P${String(i + 1).padStart(2, '0')} - Test board`, code: `c${String(i + 1).padStart(5, '0')}` }));
const CREATED = { job: JOB, link: `https://example.test/flyer/${'A'.repeat(43)}`, qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', cards: 30, card_list: CARDS };

const OPTIONS = { towns: ['Allen', 'Plano'], place_types: [{ key: 'auto_parts', label: 'Auto parts store' }, { key: 'library', label: 'Library' }], max_boards: 100 };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { (getFlyerOptions as jest.Mock).mockResolvedValue(OPTIONS); });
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
    Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, value);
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
    await act(async () => { ((container.querySelector('#fj-name') as HTMLElement).closest('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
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
      nearby_stores: [], job: JOB, progress: { verified: 1, skipped: 0, total: 30 }, box: { minLat: 32.55, maxLat: 33.4, minLng: -97.55, maxLng: -96.4 },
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

  describe('one click (FJ2)', () => {
    const submit = async () => {
      await act(async () => { ((container.querySelector('#fjo-town') as HTMLElement).closest('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      await flush();
    };
    beforeEach(() => { (listFlyerJobs as jest.Mock).mockResolvedValue([]); });

    it('sends the town, mix, budget and name; a failure keeps the same request id; success shows the handoff sheet', async () => {
      (createOneClickJob as jest.Mock).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(CREATED);
      await renderPage();
      await type('#fjo-library', '2');
      await type('#fjo-budget', '75.50');
      await type('#fjo-name', 'Sample Person');
      expect(button('Create job with 10 boards')).toBeDefined();
      await submit();
      expect(text()).toContain('nothing is made twice');
      await submit();
      const [[first], [second]] = (createOneClickJob as jest.Mock).mock.calls;
      expect(first).toEqual({ request_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/), town: 'Plano',
        mix: [{ place_type: 'auto_parts', count: 8 }, { place_type: 'library', count: 2 }], stops: [], budget_cents: 7550, pickup_name: 'Sample Person' });
      expect(second.request_id).toBe(first.request_id);
      expect(container.querySelector('.fjh-sheet')).not.toBeNull();
    });

    it('pasted stops replace the kinds of place: one flyer each, sent in order, and shown on the sheet', async () => {
      const stops = [{ name: 'Sample Coffee', address: '100 Sample St, Plano' }, { name: 'Example Library', address: '200 Example Ave, Plano' }];
      (createOneClickJob as jest.Mock).mockResolvedValue({ ...CREATED, card_list: stops.map((stop, i) => ({ source_name: `Flyer JX-0${i + 1} - ${stop.name} - Plano`, code: `c${i}`, stop })) });
      await renderPage();
      await type('#fjo-stops', 'Sample Coffee, 100 Sample St, Plano\nExample Library, 200 Example Ave, Plano');
      expect(container.querySelector('#fjo-library')).toBeNull();
      expect(container.querySelectorAll('.fja-stop-preview li')).toHaveLength(2);
      expect(button('Create job with 2 boards').disabled).toBe(false);
      await submit();
      expect(createOneClickJob).toHaveBeenCalledWith(expect.objectContaining({ stops, mix: [] }));
      expect(container.querySelector('.fjh-sheet')?.textContent).toContain('Sample Coffee, 100 Sample St, Plano');
      expect(container.querySelector('.fjh-sheet')?.textContent).toContain('Follow the stops in order');
      expect(container.querySelector('.fjh-sheet tbody tr')?.textContent).toContain('JX-01');
    });

    it('a login this page does not accept is told which one to use, in both places', async () => {
      const refused = { response: { status: 403 } };
      (listFlyerJobs as jest.Mock).mockRejectedValue(refused);
      (getFlyerOptions as jest.Mock).mockRejectedValue(refused);
      await renderPage();
      expect(text().split('sign in as ali@colaberry.com')).toHaveLength(3);
      expect(text()).not.toContain('Refresh the page');
    });

    it('the job view sets planned against placed, and edits the plan; too many stops cannot be saved', async () => {
      const ids = ['1', '2'].map((n) => `0f1e0000-0000-4000-8000-00000000c00${n}`);
      const stop = { name: 'Sample Coffee', address: '100 Sample St, Plano', directions_url: 'https://www.google.com/maps/dir/?api=1&destination=x' };
      (getFlyerJob as jest.Mock).mockResolvedValue({ job: JOB, progress: { verified: 1, skipped: 0, total: 2 }, nearby_stores: [], box: { minLat: 32, maxLat: 33, minLng: -97, maxLng: -96 },
        cards: ids.map((card_id, i) => ({ card_id, source_id: card_id, source_name: 'F', code: `c${i}`, state: i ? 'open' : 'verified', stop: i ? null : stop })),
        drops: [{ id: 'd1', card_id: ids[0], source_name: 'F', code: 'c0', outcome: 'verified', lat: 32.9, lng: -96.8, accuracy_m: 5, place_type: 'library', reject_reason: null, skip_reason: null, has_photo: false, created_at: JOB.created_at }] });
      (saveStops as jest.Mock).mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(undefined);
      await renderPage(`/admin/flyer-jobs?job=${JOB.id}`);
      expect(text()).toContain('Tasker chooses');
      expect((Array.from(container.querySelectorAll('a')).find((a) => a.textContent === 'See where') as HTMLAnchorElement).href).toContain('mlat=32.90000');
      await act(async () => { button('Edit stops').click(); });
      expect((container.querySelector('#fjs-edit') as HTMLTextAreaElement).value).toBe('Sample Coffee\t100 Sample St, Plano');
      await type('#fjs-edit', 'A, 1 A St\nB, 2 B St\nC, 3 C St');
      expect(button('Save 3 stops').disabled).toBe(true);
      expect(text()).toContain('There are 3 stops, and this job can hold 2.');
      await type('#fjs-edit', 'A, 1 A St\nB, 2 B St');
      await act(async () => { button('Save 2 stops').click(); });
      await flush();
      expect(text()).toContain('The stops could not be saved');
      expect((container.querySelector('#fjs-edit') as HTMLTextAreaElement).value).toContain('2 B St');
      await act(async () => { button('Save 2 stops').click(); });
      await flush();
      expect(saveStops).toHaveBeenLastCalledWith(JOB.id, [{ name: 'A', address: '1 A St' }, { name: 'B', address: '2 B St' }]);
      expect(container.querySelector('#fjs-edit')).toBeNull();
    });

    it('a job this request already made is opened, and an oversized mix cannot be sent', async () => {
      (createOneClickJob as jest.Mock).mockResolvedValue({ job: JOB, existing: true });
      (getFlyerJob as jest.Mock).mockResolvedValue({ job: JOB, progress: { verified: 0, skipped: 0, total: 1 }, nearby_stores: [], box: { minLat: 32, maxLat: 33, minLng: -97, maxLng: -96 }, cards: [], drops: [] });
      await renderPage();
      await type('#fjo-library', '93');
      expect(button('Create job with 101 boards').disabled).toBe(true);
      await type('#fjo-library', '1');
      await submit();
      expect(getFlyerJob).toHaveBeenCalledWith(JOB.id);
    });

    it('an open job offers the PDF, nearby shops (Use saves one) and a new link; a finished one says ready for payment', async () => {
      const view = { job: { ...JOB, area: 'Plano', budget_cents: 7500 }, progress: { verified: 0, skipped: 0, total: 1 }, box: { minLat: 32, maxLat: 33, minLng: -97, maxLng: -96 }, cards: [], drops: [],
        nearby_stores: [{ chain: 'fedex_office', address: '1 Sample Rd', lat: 33.01, lng: -96.7, miles: 1.2 }] };
      (getFlyerJob as jest.Mock).mockResolvedValue(view);
      (newJobLink as jest.Mock).mockResolvedValue(CREATED);
      (flyerPdfUrl as jest.Mock).mockRejectedValue(new Error('x'));
      jest.spyOn(window, 'confirm').mockReturnValue(true);
      await renderPage(`/admin/flyer-jobs?job=${JOB.id}`);
      expect(text()).toContain('Budget $75');
      expect(text()).toContain('1 Sample Rd, 1.2 mi');
      await act(async () => { button('Use').click(); });
      expect(updatePickup).toHaveBeenCalledWith(JOB.id, { ...JOB.pickup, store: 'FedEx Office', address: '1 Sample Rd' });
      await act(async () => { button('Download the print PDF').click(); });
      await flush();
      expect(text()).toContain('The print file could not be made');
      await act(async () => { button('New tasker link').click(); });
      await flush();
      expect((container.querySelector('input[aria-label="Tasker link"]') as HTMLInputElement).value).toBe(CREATED.link);
      act(() => { root.unmount(); });
      container.remove();
      (getFlyerJob as jest.Mock).mockResolvedValue({ ...view, job: { ...view.job, status: 'complete' }, progress: { verified: 1, skipped: 0, total: 1 } });
      await renderPage(`/admin/flyer-jobs?job=${JOB.id}`);
      expect(text()).toContain('Ready for payment');
      expect(button('Download the print PDF')).toBeUndefined();
    });
  });
});
