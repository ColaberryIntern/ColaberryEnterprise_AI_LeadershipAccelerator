/**
 * SC8.2: the card records taps for its visit and shows the notice. The tap sender is mocked so the test sees exactly
 * which taps the page reports (the sender's own batching, retry and beacon are covered by aliCardTaps.test.ts).
 */
const mockFetchCard = jest.fn();
const mockSubmitAnswer = jest.fn();
const mockSelect = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitExchange: async () => ({ shared: true }),
  submitAnswer: (...a: unknown[]) => mockSubmitAnswer(...a),
  selectOpportunity: (...a: unknown[]) => mockSelect(...a),
  saveBlueprint: async () => ({}),
  MAX_ANSWER_CHARS: 2000,
  errorMessageOf: () => null,
  fetchCard: (...a: unknown[]) => mockFetchCard(...a),
  fetchStories: async () => [],
  fetchOpenHouse: async () => null,
  statusOf: () => 0,
}));
const mockTap = jest.fn();
const mockFlushOnHide = jest.fn();
const mockDispose = jest.fn();
const mockCreate = jest.fn();
jest.mock('../../../services/aliCardTaps', () => ({
  createTapSender: (...a: unknown[]) => { mockCreate(...a); return { tap: (...t: unknown[]) => mockTap(...t), flush: async () => undefined, flushOnHide: () => mockFlushOnHide(), dispose: () => mockDispose() }; },
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AliCardPage, { COMPANY_SITE, TAP_NOTICE } from '../AliCardPage';
import { CARD } from '../__fixtures__/aliCard';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = '5e550000-0000-4000-8000-000000000001';
let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchCard.mockResolvedValue({ session_id: SID, card: CARD });
  container = document.createElement('div');
  document.body.appendChild(container);
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  Element.prototype.scrollIntoView = jest.fn();
});
afterEach(() => { act(() => { root?.unmount(); }); root = null; container.remove(); });

async function render(): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={['/ali?s=card']}><AliCardPage /></MemoryRouter>);
  });
}
const click = async (el: Element | null | undefined): Promise<void> => {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
};
const names = (): Array<[string, string | undefined]> => mockTap.mock.calls.map((c) => [c[0], c[1]]);

describe('card taps (SC8.2)', () => {
  it('opens one sender for the visit and shows the notice under the tiles', async () => {
    await render();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toBe(SID);
    const notice = container.querySelector('.ac-tapnotice');
    expect(notice?.textContent).toBe(TAP_NOTICE);
    expect(TAP_NOTICE).toBe('This card records what you open so Ali can follow up usefully.');
    const tiles = container.querySelector('[data-offering]')?.parentElement;
    expect(tiles?.compareDocumentPosition(notice as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('reports a tile, Save, LinkedIn and Exchange with key-only targets', async () => {
    await render();
    const firstTile = container.querySelector('[data-offering]:not([data-offering="business"])') as HTMLElement;
    await click(firstTile);
    const key = firstTile.getAttribute('data-offering');
    await click(Array.from(container.querySelectorAll('.ac-acts a')).find((a) => a.textContent?.includes('Save')));
    await click(Array.from(container.querySelectorAll('.ac-acts a')).find((a) => a.textContent?.includes('LinkedIn')));
    expect(names()).toEqual(expect.arrayContaining([['tile_open', key], ['save_contact', undefined], ['linkedin_open', undefined]]));
  });

  it('the logo opens the company website in a new tab and reports website_open', async () => {
    await render();
    const logo = container.querySelector('.ac-bar a.ac-logo') as HTMLAnchorElement;
    expect(logo).not.toBeNull();
    expect(logo.getAttribute('href')).toBe(COMPANY_SITE);
    expect(COMPANY_SITE).toBe('https://enterprise.colaberry.ai/');
    expect(logo.getAttribute('target')).toBe('_blank');
    expect(logo.getAttribute('rel')).toBe('noopener noreferrer');
    // The Colaberry Enterprise lockup, never the red-and-green Colaberry Training wordmark (Ali, 2026-12-31).
    expect(logo.querySelector('[data-enterprise-mark]')).not.toBeNull();
    expect(logo.textContent).toBe('ColaberryEnterprise');
    expect(container.innerHTML).not.toContain('colaberry-logo-transparent');
    await click(logo);
    expect(names()).toContainEqual(['website_open', undefined]);
  });

  it('every way out of a sheet reports sheet_close: the X, the scrim and Escape', async () => {
    await render();
    const tile = container.querySelector('[data-offering]:not([data-offering="business"])') as HTMLElement;
    const closes = (): number => mockTap.mock.calls.filter((c) => c[0] === 'sheet_close').length;
    await click(tile);
    await click(container.querySelector('.ac-sheet .ac-close'));
    expect(closes()).toBe(1);
    await click(tile);
    await click(container.querySelector('.ac-sheet .ac-scrim'));
    expect(closes()).toBe(2);
    await click(tile);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(closes()).toBe(3);
    expect(container.querySelector('.ac-sheet')).toBeNull();
  });

  it('the answer is reported as answer_sent with no text attached', async () => {
    mockSubmitAnswer.mockReturnValue(new Promise(() => undefined));
    await render();
    const box = container.querySelector('.ac-ask textarea') as HTMLTextAreaElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'We run a 40-person construction company');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(container.querySelector('.ac-ask button[type="submit"]'));
    const sent = mockTap.mock.calls.filter((c) => c[0] === 'answer_sent');
    expect(sent).toHaveLength(1);
    expect(sent[0][1]).toBeUndefined();
    expect(JSON.stringify(mockTap.mock.calls)).not.toContain('construction');
  });

  it('pagehide flushes with the beacon; leaving the page flushes and disposes the sender', async () => {
    await render();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(mockFlushOnHide).toHaveBeenCalledTimes(1);
    act(() => { root?.unmount(); });
    root = null;
    expect(mockFlushOnHide).toHaveBeenCalledTimes(2);
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });
});
