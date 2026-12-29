import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AdminBrandEnginePage from '../AdminBrandEnginePage';
import { MarketingBrandProvider, useMarketingBrand } from '../../MarketingBrandContext';
import * as queueModule from '../../../../../services/brandEngineApi';
import * as brandModule from '../../../../../services/adminBrandApi';

/**
 * The brand engine inside the marketing shell follows the brand bar. Before: Ali picked another brand in the bar
 * ("Everything below is this brand only") and the page kept showing the brand in its URL, so every brand looked
 * the same. On arrival the URL still wins, so an approval email opens its own brand.
 */

jest.mock('../../../../../services/brandEngineApi', () => ({ getWeek: jest.fn(), approve: jest.fn(), edit: jest.fn(), reschedule: jest.fn(), skip: jest.fn(), profileLink: jest.fn() }));
jest.mock('../../../../../services/adminBrandApi', () => ({ listBrands: jest.fn() }));
jest.mock('../ResultsPanel', () => ({ __esModule: true, default: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const q = queueModule as jest.Mocked<typeof queueModule>;
const b = brandModule as jest.Mocked<typeof brandModule>;
const SPLIT = 'f07455ca-e17e-469c-93ad-44c43ba6d3f2';
const OTHER = '920d1a25-f1e3-406b-972d-d2c611909dac';
const BRANDS = [{ id: SPLIT, name: 'Split the Work' }, { id: OTHER, name: 'Refactored.ai' }] as brandModule.Brand[];

let host: HTMLDivElement;
let root: Root;
let pick: (id: string) => void = () => undefined;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const $ = (sel: string) => host.querySelector(sel) as HTMLElement | null;

function Bar() {
  const { brandId, setBrandId } = useMarketingBrand();
  pick = setBrandId;
  return <span data-testid="bar-brand">{brandId}</span>;
}

async function mount(url: string, remembered: string | null) {
  const store = { getItem: () => remembered, setItem: () => undefined, removeItem: () => undefined };
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <MarketingBrandProvider store={store} load={b.listBrands}>
          <Bar />
          <AdminBrandEnginePage />
        </MarketingBrandProvider>
      </MemoryRouter>,
    );
  });
  await flush();
}

const noProgram = () => Object.assign(new Error('x'), { response: { status: 404, data: { error_class: 'NoProgram' } } });

beforeEach(() => {
  jest.resetAllMocks();
  b.listBrands.mockResolvedValue({ brands: BRANDS, scope_mode: 'scoped' });
  q.getWeek.mockImplementation(async (id: string) => {
    if (id !== SPLIT) throw noProgram();
    return { brand_id: SPLIT, week_start: '2026-12-28', today: '2026-12-29', today_slots: [], week: [] };
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('Brand engine follows the marketing brand bar', () => {
  it('picking another brand in the bar opens that brand, not the one in the URL', async () => {
    await mount(`/admin/marketing/brand-engine?brand=${SPLIT}&tab=week`, SPLIT);
    expect(q.getWeek).toHaveBeenLastCalledWith(SPLIT, undefined);
    expect($('h1')?.textContent).toBe('Split the Work');

    await act(async () => { pick(OTHER); });
    await flush();

    expect(q.getWeek).toHaveBeenLastCalledWith(OTHER, undefined);
    expect($('h1')?.textContent).toBe('Refactored.ai');
    expect($('[data-testid="brand-engine-empty"]')?.textContent).toContain('has no content program');
  });

  it('on arrival the URL wins and the bar moves to match it (an approval email opens its own brand)', async () => {
    await mount(`/admin/marketing/brand-engine?brand=${SPLIT}`, OTHER);
    expect(q.getWeek).toHaveBeenCalledWith(SPLIT, undefined);
    expect(q.getWeek).not.toHaveBeenCalledWith(OTHER, undefined);
    expect($('[data-testid="bar-brand"]')?.textContent).toBe(SPLIT);
  });

  it('with no brand in the URL, the brand chosen in the bar opens', async () => {
    await mount('/admin/marketing/brand-engine', SPLIT);
    expect(q.getWeek).toHaveBeenCalledWith(SPLIT, undefined);
  });

  it('works on its own, outside the marketing shell, as before', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={[`/admin/marketing/brand-engine?brand=${SPLIT}`]}><AdminBrandEnginePage /></MemoryRouter>); });
    await flush();
    expect(q.getWeek).toHaveBeenCalledWith(SPLIT, undefined);
  });
});
