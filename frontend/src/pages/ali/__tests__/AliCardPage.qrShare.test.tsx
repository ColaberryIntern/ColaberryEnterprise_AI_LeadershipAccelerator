/**
 * Share my QR code (2026-12-28): the link under Ali's name covers the card with the share QR and Back returns to the
 * card where it was, without loading the card again. The tap sender is mocked so the test sees the tap.
 */
const mockFetchCard = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitExchange: async () => ({ shared: true }),
  submitAnswer: async () => ({}),
  selectOpportunity: async () => ({}),
  saveBlueprint: async () => ({}),
  MAX_ANSWER_CHARS: 2000,
  errorMessageOf: () => null,
  fetchCard: (...a: unknown[]) => mockFetchCard(...a),
  fetchStories: async () => [],
  fetchOpenHouse: async () => null,
  statusOf: () => 0,
}));
const mockTap = jest.fn();
jest.mock('../../../services/aliCardTaps', () => ({
  createTapSender: () => ({ tap: (...t: unknown[]) => mockTap(...t), flush: async () => undefined, flushOnHide: () => undefined, dispose: () => undefined }),
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import AliCardPage from '../AliCardPage';
import { SHARE_QR_SRC } from '../../../components/ali/QrShare';
import { CARD } from '../__fixtures__/aliCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;
let where: { hash: string; search: string } = { hash: '', search: '' };
let path = '';
let goBack: () => void = () => undefined;
function Probe(): null {
  const l = useLocation();
  const nav = useNavigate();
  where = { hash: l.hash, search: l.search };
  path = l.pathname;
  goBack = () => nav(-1);
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchCard.mockResolvedValue({ session_id: '5e550000-0000-4000-8000-000000000001', card: CARD });
  container = document.createElement('div');
  document.body.appendChild(container);
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(window, 'scrollY', { value: 420, configurable: true });
});
afterEach(() => { act(() => { root?.unmount(); }); root = null; container.remove(); });

async function render(url = '/ali?s=card'): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={['/', url]} initialIndex={1}><AliCardPage /><Probe /></MemoryRouter>);
  });
}
const link = (): HTMLButtonElement | null => Array.from(container.querySelectorAll<HTMLButtonElement>('.ac-id button')).find((b) => b.textContent === 'Share my QR code') ?? null;
const dialog = (): HTMLElement | null => container.querySelector('[role="dialog"]');
const main = (): HTMLElement => container.querySelector('main.ac-main') as HTMLElement;
const backBtn = (): HTMLButtonElement => Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Back to the card') as HTMLButtonElement;
async function openQr(): Promise<void> { await act(async () => { link()!.click(); }); }

describe('Share my QR code', () => {
  it('sits under the name and role, and opens the share QR over the card with one tap recorded', async () => {
    await render();
    const l = link();
    expect(l).not.toBeNull();
    expect(l!.previousElementSibling?.className).toBe('ac-role');
    expect(dialog()).toBeNull();
    await openQr();
    expect(mockTap.mock.calls.map((c) => c[0])).toEqual(['qr_share_open']);
    expect(where).toEqual({ hash: '#qr', search: '?s=card' });
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.querySelector('h2')?.textContent).toBe(CARD.identity.name);
    expect(d.querySelector('img')?.getAttribute('src')).toBe(SHARE_QR_SRC);
    expect(SHARE_QR_SRC).toBe('/api/ali/qr?for=share');
    expect(main().hidden).toBe(true);
    expect(document.activeElement).toBe(backBtn());
  });

  it('Back returns to the card where it was: same visit, scroll restored, focus on the link', async () => {
    await render();
    await openQr();
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
    await act(async () => { backBtn().click(); });
    expect(dialog()).toBeNull();
    expect(main().hidden).toBe(false);
    expect(where).toEqual({ hash: '', search: '?s=card' });
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 420);
    expect(document.activeElement).toBe(link());
    expect(mockFetchCard).toHaveBeenCalledTimes(1);
  });

  it('Back leaves no extra step behind: one more back step leaves the card the way the visitor came', async () => {
    await render();
    await openQr();
    await act(async () => { backBtn().click(); });
    expect(path).toBe('/ali');
    await act(async () => { goBack(); });
    expect(path).toBe('/');
  });

  it('only #qr opens it: another hash shows the card', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<MemoryRouter initialEntries={['/ali?s=card#quote']}><AliCardPage /><Probe /></MemoryRouter>);
    });
    expect(dialog()).toBeNull();
    expect(main().hidden).toBe(false);
  });

  it("the phone's own back step closes it too", async () => {
    await render();
    await openQr();
    await act(async () => { goBack(); });
    expect(dialog()).toBeNull();
    expect(main().hidden).toBe(false);
    expect(where.hash).toBe('');
    expect(mockFetchCard).toHaveBeenCalledTimes(1);
  });

  it('Escape closes it', async () => {
    await render();
    await openQr();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()).toBeNull();
    expect(where.hash).toBe('');
  });

  it('a link straight to /ali#qr opens it, and Back stays on the card instead of leaving', async () => {
    await act(async () => {
      root = createRoot(container);
      root.render(<MemoryRouter initialEntries={['/ali?s=card#qr']}><AliCardPage /><Probe /></MemoryRouter>);
    });
    expect(dialog()).not.toBeNull();
    await act(async () => { backBtn().click(); });
    expect(dialog()).toBeNull();
    expect(where).toEqual({ hash: '', search: '?s=card' });
    expect(main().hidden).toBe(false);
  });

  it('says so when the QR does not load', async () => {
    await render();
    await openQr();
    await act(async () => { dialog()!.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('The QR code did not load. Check your connection and try again.');
  });
});
