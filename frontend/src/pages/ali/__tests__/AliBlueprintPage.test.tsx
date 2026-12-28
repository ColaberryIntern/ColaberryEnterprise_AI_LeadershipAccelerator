/**
 * SC4.4: /ali/b/:token, a saved blueprint. The API is mocked; AliCardPage is replaced by a marker so "shows the
 * standard card" is visible without loading the card's own requests (its behavior has its own suite).
 */
const mockFetchSaved = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  fetchSavedBlueprint: (...a: unknown[]) => mockFetchSaved(...a),
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
  errorMessageOf: () => null,
}));
jest.mock('../AliCardPage', () => function StandardCard() { return <div data-testid="standard-card">card</div>; });

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AliBlueprintPage from '../AliBlueprintPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = 'tok00000000000000000000000000001';
const SAVED = {
  industry_name: 'Construction', expires_at: '2027-04-12T15:00:00.000Z',
  selected: {
    key: 'construction.faster_estimates', title: 'Faster estimates', unit: 'estimates', blurb: 'b', incoming: 'Request arrives',
    ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Read the request', 'Price it', 'Draft the estimate', 'Chase the reply'],
    outputs: ['o1', 'o2', 'o3', 'o4'], human_gates: ['Approve the price', 'Approve what goes out'],
    inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.75 },
    figures: { hoursAll: 2340, current: 70200, recovered: 52650, remaining: 17550, hours: 1755, workdays: 219.4, perWeek: 33.75 },
  },
};

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  jest.clearAllMocks();
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(token: string): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={[`/ali/b/${token}`]}>
        <Routes>
          <Route path="/ali/b/:token" element={<AliBlueprintPage />} />
          <Route path="/ali" element={<div data-testid="card-route">card route</div>} />
        </Routes>
      </MemoryRouter>,
    );
  });
}
const $ = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const byText = (sel: string, t: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(t)) as HTMLElement | undefined;

describe('/ali/b/:token', () => {
  it('a live link shows the saved blueprint at the saved numbers, with its crumb and the date it stays open', async () => {
    mockFetchSaved.mockResolvedValue(SAVED);
    await render(TOKEN);
    expect(mockFetchSaved).toHaveBeenCalledWith(TOKEN);
    expect($('.ac-blueprint .ac-crumb')?.textContent).toBe('Construction / Faster estimates');
    expect($('.ac-big')?.textContent).toBe('$52,650');
    expect($('.ac-savednote')?.textContent).toBe('Your saved blueprint. This private link works until April 12, 2027.');
    expect($('.ac-back')).toBeNull();
    expect(byText('button', 'Get my AI Blueprint')).toBeUndefined();
    expect(byText('button', 'See the other opportunities')).toBeUndefined();
  });

  it('"Build this with Ali" opens the card', async () => {
    mockFetchSaved.mockResolvedValue(SAVED);
    await render(TOKEN);
    await act(async () => { byText('button', 'Build this with Ali')!.click(); });
    expect($('[data-testid="card-route"]')).not.toBeNull();
  });

  it('an expired or unknown link (404) shows the standard card', async () => {
    mockFetchSaved.mockRejectedValue({ response: { status: 404 } });
    await render(TOKEN);
    expect($('[data-testid="standard-card"]')).not.toBeNull();
    expect($('.ac-blueprint')).toBeNull();
  });

  it('a malformed token shows the standard card without asking the server', async () => {
    await render('not-a-token');
    expect(mockFetchSaved).not.toHaveBeenCalled();
    expect($('[data-testid="standard-card"]')).not.toBeNull();
  });

  it('any other failure offers Try again, which asks once more', async () => {
    mockFetchSaved.mockRejectedValueOnce({ response: { status: 500 } }).mockResolvedValueOnce(SAVED);
    await render(TOKEN);
    expect($('h1')?.textContent).toBe('Your blueprint did not load');
    await act(async () => { byText('button', 'Try again')!.click(); });
    expect(mockFetchSaved).toHaveBeenCalledTimes(2);
    expect($('.ac-big')?.textContent).toBe('$52,650');
  });
});
