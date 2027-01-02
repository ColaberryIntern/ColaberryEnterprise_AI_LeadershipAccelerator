/**
 * FJ1: /flyer/:token, the tasker's page. The API is mocked; geolocation and the photo input are driven by hand.
 * No @testing-library in this repo: react-dom/client + act, as AliBlueprintPage.test.tsx does.
 */
const mockGet = jest.fn();
const mockDrop = jest.fn();
const mockSkip = jest.fn();
jest.mock('../../../services/flyerJobApi', () => ({
  getTaskerJob: (...a: unknown[]) => mockGet(...a),
  postDrop: (...a: unknown[]) => mockDrop(...a),
  postSkip: (...a: unknown[]) => mockSkip(...a),
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
  errorOf: (e: { response?: { data?: { error?: string } } }) => e?.response?.data?.error ?? null,
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import FlyerJobPage from '../FlyerJobPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = 'A'.repeat(43);
const card = (n: number) => ({ card_id: `0f1e0000-0000-4000-8000-00000000000${n}`, source_name: `Flyer P0${n} - Test board`, code: `c0000${n}`, state: 'open', place_type: null, last_reject: null });
const JOB = {
  name: 'Round 1 test', status: 'open', pickup: { name: null, store: 'Test print shop', address: '1 Sample St', order_ref: 'ORD-9', notes: null },
  progress: { verified: 0, skipped: 0, total: 3 },
  place_types: [{ key: 'coffee_shop', label: 'Coffee shop' }, { key: 'library', label: 'Library' }],
  cards: [card(1), card(2), card(3)],
};
const reply = (outcome: string, extra: object = {}) => ({
  created: true, progress: { verified: outcome === 'verified' ? 1 : 0, skipped: outcome === 'skipped' ? 1 : 0, total: 3 },
  drop: { card_id: card(1).card_id, outcome, place_type: outcome === 'verified' ? 'coffee_shop' : null, message: null, ...extra },
});

let container: HTMLDivElement;
let root: Root | null = null;
let geo: { getCurrentPosition: jest.Mock };
beforeEach(() => {
  jest.clearAllMocks();
  geo = { getCurrentPosition: jest.fn((ok: PositionCallback) => ok({ coords: { latitude: 32.9, longitude: -96.8, accuracy: 12 } } as GeolocationPosition)) };
  Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function flush() { await act(async () => { await Promise.resolve(); }); await act(async () => { await Promise.resolve(); }); }
async function render(token = TOKEN): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[`/flyer/${token}`]}><Routes><Route path="/flyer/:token" element={<FlyerJobPage />} /></Routes></MemoryRouter>);
  });
  await flush();
}
const text = () => container.textContent ?? '';
const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
async function click(el: HTMLElement) { await act(async () => { el.click(); }); await flush(); }
async function choosePhoto() {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'flyer.jpg', { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  return file;
}
async function choosePlace(key: string) {
  const sel = container.querySelector('select') as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, key);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('/flyer/:token', () => {
  it('leads the tasker to the next stop, then to the one after it once the first is placed', async () => {
    const stop = (n: number) => ({ name: `Stop ${n}`, address: `${n} Sample St, Plano`, directions_url: `https://www.google.com/maps/dir/?api=1&destination=${n}` });
    mockGet.mockResolvedValue({ ...JOB, cards: [1, 2, 3].map((n) => ({ ...card(n), stop: n === 3 ? null : stop(n) })) });
    mockSkip.mockResolvedValue(reply('skipped'));
    await render();
    const next = () => container.querySelector('.fj-next') as HTMLElement | null;
    expect(next()?.textContent).toContain('Next stop: number 1');
    expect(next()?.textContent).toContain('1 Sample St, Plano');
    expect(next()?.textContent).toContain('Post flyer P01 here');
    expect(next()?.querySelector('a')?.getAttribute('href')).toContain('destination=1');
    await click(button('Stop 1'));
    expect(text()).toContain('If this place says no, post the flyer somewhere nearby');
    await click(button('Refused / skip'));
    await click(button('Confirm skip'));
    expect(next()?.textContent).toContain('Next stop: number 2');
    expect(next()?.querySelector('a')?.getAttribute('href')).toContain('destination=2');
  });

  it('a job without stops shows no directions', async () => {
    mockGet.mockResolvedValue(JOB);
    await render();
    expect(container.querySelector('.fj-next')).toBeNull();
    expect(text()).not.toContain('Take me there');
  });

  it('shows the job name, pickup, "0 of 3 placed" and every card with its code', async () => {
    mockGet.mockResolvedValue(JOB);
    await render();
    expect(mockGet).toHaveBeenCalledWith(TOKEN);
    expect(text()).toContain('Round 1 test');
    expect(text()).toContain('0 of 3 placed');
    expect(text()).toContain('Test print shop');
    expect(text()).toContain('ORD-9');
    expect(container.querySelectorAll('.fj-card')).toHaveLength(3);
    expect(text()).toContain('Code c00002');
  });

  it('an unknown link says it does not work; any other failure offers Try again, which reloads', async () => {
    mockGet.mockRejectedValueOnce({ response: { status: 404 } });
    await render();
    expect(text()).toContain('This link does not work');
    act(() => root?.unmount());
    root = null;
    mockGet.mockRejectedValueOnce({ response: { status: 500 } }).mockResolvedValueOnce(JOB);
    await render();
    expect(text()).toContain('did not load');
    await click(button('Try again'));
    expect(text()).toContain('0 of 3 placed');
  });

  it('a card saves only with a location, a photo and a place type, then shows Placed and the new progress', async () => {
    mockGet.mockResolvedValue(JOB);
    mockDrop.mockResolvedValue(reply('verified'));
    await render();
    await click(container.querySelector('.fj-card-head') as HTMLElement);
    expect(button('Save').disabled).toBe(true);
    expect(text()).toContain('Tap "I\'m here" first.');
    await click(button("I'm here"));
    expect(geo.getCurrentPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ enableHighAccuracy: true }));
    expect(text()).toContain('within about 12 m');
    const file = await choosePhoto();
    expect(container.querySelector('input[type="file"]')?.getAttribute('capture')).toBe('environment');
    expect(button('Save').disabled).toBe(true);
    await choosePlace('coffee_shop');
    await click(button('Save'));
    expect(mockDrop).toHaveBeenCalledWith(TOKEN, card(1).card_id, { lat: 32.9, lng: -96.8, accuracy_m: 12, place_type: 'coffee_shop', photo: file });
    expect(text()).toContain('1 of 3 placed');
    expect(text()).toContain('Placed: Coffee shop');
  });

  it('a rejected drop shows the server reason and keeps the card open for another try', async () => {
    mockGet.mockResolvedValue(JOB);
    mockDrop.mockResolvedValue(reply('rejected', { message: 'This spot is within 150 m of another flyer in this job. Pick a different place.' }));
    await render();
    await click(container.querySelector('.fj-card-head') as HTMLElement);
    await click(button("I'm here"));
    await choosePhoto();
    await choosePlace('library');
    await click(button('Save'));
    expect(text()).toContain('within 150 m of another flyer');
    expect(text()).toContain('0 of 3 placed');
    expect(button('Save').disabled).toBe(true);
  });

  it('a blocked location says how to fix it; a failed save says to tap Save again', async () => {
    mockGet.mockResolvedValue(JOB);
    geo.getCurrentPosition.mockImplementationOnce((_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError));
    mockDrop.mockRejectedValue({ response: { status: 0 } });
    await render();
    await click(container.querySelector('.fj-card-head') as HTMLElement);
    await click(button("I'm here"));
    expect(text()).toContain('Location is blocked');
    await click(button("I'm here"));
    await choosePhoto();
    await choosePlace('library');
    await click(button('Save'));
    expect(text()).toContain('tap Save again');
  });

  it('Refused / skip sends the optional reason and marks the card skipped', async () => {
    mockGet.mockResolvedValue(JOB);
    mockSkip.mockResolvedValue(reply('skipped'));
    await render();
    await click(container.querySelector('.fj-card-head') as HTMLElement);
    await click(button('Refused / skip'));
    const input = container.querySelector('.fj-skip input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Manager said no ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('Confirm skip'));
    expect(mockSkip).toHaveBeenCalledWith(TOKEN, card(1).card_id, 'Manager said no');
    expect(text()).toContain('Skipped');
    expect(text()).toContain('0 of 3 placed, 1 skipped');
  });

  it('a refused drop empties the photo box, so the same photo can be chosen again (found in the live check, 2026-12-31)', async () => {
    mockGet.mockResolvedValue(JOB);
    mockDrop.mockResolvedValue(reply('rejected', { message: 'This spot is outside the job area.' }));
    await render();
    await click(container.querySelector('.fj-card-head') as HTMLElement);
    await click(button("I'm here"));
    await choosePhoto();
    await choosePlace('coffee_shop');
    const before = container.querySelector('input[type="file"]') as HTMLInputElement;
    await click(button('Save'));
    const after = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(after).not.toBe(before);
    expect(after.files).toHaveLength(0);
    await click(button("I'm here"));
    await choosePhoto();
    expect(button('Save').disabled).toBe(false);
  });
});
