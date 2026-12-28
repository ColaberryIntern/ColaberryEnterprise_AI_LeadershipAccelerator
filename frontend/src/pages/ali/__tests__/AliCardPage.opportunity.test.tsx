/**
 * SC4.2 and SC4.4: opening an opportunity on /ali and saving it as a private link. Split from AliCardPage.test.tsx
 * (500-line ceiling); same mocked API and 390 px setup.
 */
const mockFetchCard = jest.fn();
const mockFetchStories = jest.fn();
const mockFetchOpenHouse = jest.fn();
const mockSubmitExchange = jest.fn();
const mockSubmitAnswer = jest.fn();
const mockSelect = jest.fn();
const mockSave = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitExchange: (...a: unknown[]) => mockSubmitExchange(...a),
  submitAnswer: (...a: unknown[]) => mockSubmitAnswer(...a),
  selectOpportunity: (...a: unknown[]) => mockSelect(...a),
  saveBlueprint: (...a: unknown[]) => mockSave(...a),
  MAX_ANSWER_CHARS: 2000,
  errorMessageOf: () => null,
  fetchCard: (...a: unknown[]) => mockFetchCard(...a),
  fetchStories: (...a: unknown[]) => mockFetchStories(...a),
  fetchOpenHouse: (...a: unknown[]) => mockFetchOpenHouse(...a),
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
}));
const mockLive = jest.fn(() => false);
const mockViewAs = jest.fn(() => false);
jest.mock('../../../utils/participantToken', () => ({ hasLiveParticipantSession: () => mockLive(), isReadOnlyParticipantSession: () => mockViewAs() }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AliCardPage from '../AliCardPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { CARD } from '../__fixtures__/aliCard';

let container: HTMLDivElement;
let root: Root | null = null;
const scrollTo = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchCard.mockResolvedValue({ session_id: '5e550000-0000-4000-8000-000000000001', card: CARD });
  mockFetchStories.mockResolvedValue([]);
  mockFetchOpenHouse.mockResolvedValue(null);
  container = document.createElement('div');
  document.body.appendChild(container);
  window.innerWidth = 390;
  window.innerHeight = 760;
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 0, writable: true });
});
afterEach(() => { act(() => { root?.unmount(); }); root = null; container.remove(); });

async function render(url = '/ali?s=sum777', routed = false): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[url]}>{routed ? (
      <Routes>
        <Route path="/ali" element={<AliCardPage />} />
        <Route path="/portal/client/card/:sid" element={<p data-testid="claim">claim</p>} />
      </Routes>
    ) : <AliCardPage />}</MemoryRouter>);
  });
}
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
const byText = (sel: string, text: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(text));
const tile = (key: string) => container.querySelector(`[data-offering="${key}"]`);
const sheet = () => container.querySelector('[role="dialog"]');

describe('SC4.2: opening an opportunity', () => {
  const SID = '5e550000-0000-4000-8000-000000000001';
  const card = (rank: number, title: string) => ({
    rank, key: `logistics.k${rank}`, title, blurb: 'b', tag: 'common', tag_label: 'Common in your industry', quote: null, range: { low: 27000, high: 53000 }, unit: 'loads',
  });
  const RESULT = { profile: { industry_id: 'logistics', industry_name: 'Logistics', size: null, place: null }, opportunities: [card(1, 'Dispatch'), card(2, 'Proof of delivery'), card(3, 'Driver logs')] };
  const SELECTED = {
    key: 'logistics.k2', title: 'Proof of delivery', unit: 'loads', blurb: 'b', incoming: 'A load is delivered',
    ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Collect the photo', 'Match the order', 'File the record', 'Tell the customer'],
    outputs: ['o1', 'o2', 'o3', 'o4'], human_gates: ['Approve the exception', 'Approve the invoice'],
    inputs: { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 },
  };
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
    mockSubmitAnswer.mockResolvedValue(RESULT);
  });
  async function toList(routed = false): Promise<void> {
    await render(undefined, routed);
    await act(async () => {
      const ta = container.querySelector('.ac-ask textarea') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(ta, 'We run 50 trucks.');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byText('.ac-ask button', 'Show my opportunities'));
  }
  const listShown = () => !(container.querySelector('.ac-opps-view')?.parentElement as HTMLElement).hidden;

  it('a library pick asks the select route with this visit\'s session and opens the blueprint at the check case', async () => {
    mockSelect.mockResolvedValue(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    expect(mockSelect).toHaveBeenCalledTimes(1);
    expect(mockSelect.mock.calls[0].slice(0, 2)).toEqual([SID, 'logistics.k2']);
    expect(typeof mockSelect.mock.calls[0][2]).toBe('string');
    expect(container.querySelector('.ac-blueprint .ac-crumb')?.textContent).toBe('Logistics / Proof of delivery');
    expect(container.querySelector('.ac-big')?.textContent).toBe('$42,120');
    expect(listShown()).toBe(false);
  });

  it('"See the other opportunities" goes back to the same three without asking again', async () => {
    mockSelect.mockResolvedValue(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('button', 'See the other opportunities'));
    expect(container.querySelector('.ac-blueprint')).toBeNull();
    expect(listShown()).toBe(true);
    expect(Array.from(container.querySelectorAll('.ac-opp b')).map((b) => b.textContent)).toEqual(['Dispatch', 'Proof of delivery', 'Driver logs']);
    expect(mockSubmitAnswer).toHaveBeenCalledTimes(1);
  });

  it('the visitor\'s own problem opens a blueprint from the template with no request', async () => {
    await toList();
    await click(byText('button', 'I have a different problem'));
    await act(async () => {
      const el = container.querySelector('input[aria-label="Describe your problem"]') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, 'late invoices');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { container.querySelector('.ac-otherbox')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await click(container.querySelectorAll('.ac-opp')[0]);
    expect(mockSelect).not.toHaveBeenCalled();
    expect(container.querySelector('.ac-blueprint .ac-crumb')?.textContent).toBe('Logistics / Late invoices');
    expect(container.querySelector('.ac-bigsub')?.textContent).toBe('30 requests a week, 30 minutes each, at $30 an hour');
  });

  it('while it loads it says so; a failed select offers Try again, which opens it', async () => {
    let fail: (e: unknown) => void = () => undefined;
    mockSelect.mockImplementationOnce(() => new Promise((_ok, f) => { fail = f; })).mockResolvedValueOnce(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    expect(container.querySelector('section[aria-label="Your AI Blueprint"] h2')?.textContent).toBe('Building your blueprint');
    await act(async () => { fail({ response: { status: 500 } }); });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not go through. Try again.');
    await click(byText('section[aria-label="Your AI Blueprint"] button', 'Try again'));
    expect(mockSelect).toHaveBeenCalledTimes(2);
    expect(container.querySelector('.ac-big')?.textContent).toBe('$42,120');
  });

  it('a late reply for the first pick never opens under the second', async () => {
    const replies: Array<(v: unknown) => void> = [];
    mockSelect.mockImplementation(() => new Promise((r) => { replies.push(r); }));
    const DISPATCH = { ...SELECTED, key: 'logistics.k1', title: 'Dispatch' };
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('section[aria-label="Your AI Blueprint"] button', 'Back'));
    expect(listShown()).toBe(true);
    await click(container.querySelectorAll('.ac-opp')[0]);
    await act(async () => { replies[0](SELECTED); });
    expect(container.querySelector('.ac-blueprint')).toBeNull();
    expect(container.querySelector('section[aria-label="Your AI Blueprint"] h2')?.textContent).toBe('Building your blueprint');
    await act(async () => { replies[1](DISPATCH); });
    expect(container.querySelector('.ac-blueprint .ac-crumb')?.textContent).toBe('Logistics / Dispatch');
  });

  it('a late failure for the first pick never shows an error on the second', async () => {
    const settle: Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }> = [];
    mockSelect.mockImplementation(() => new Promise((ok, fail) => { settle.push({ ok, fail }); }));
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('section[aria-label="Your AI Blueprint"] button', 'Back'));
    await click(container.querySelectorAll('.ac-opp')[0]);
    await act(async () => { settle[0].fail({ response: { status: 500 } }); });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { settle[1].ok({ ...SELECTED, key: 'logistics.k1', title: 'Dispatch' }); });
    expect(container.querySelector('.ac-blueprint .ac-crumb')?.textContent).toBe('Logistics / Dispatch');
  });

  const typeInto = async (label: string, value: string): Promise<void> => {
    await act(async () => {
      const el = Array.from(container.querySelectorAll('.ac-getbp label')).find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('SC4.4: on a library pick "Get my AI Blueprint" saves a private link with this visit\'s session, the pick and the numbers', async () => {
    mockSelect.mockResolvedValue(SELECTED);
    mockSave.mockResolvedValue({ path: '/ali/b/tok00000000000000000000000000001', expires_at: '2027-04-12T15:00:00.000Z', email: 'sent' });
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('button', 'Get my AI Blueprint'));
    expect(sheet()).toBeNull();
    await typeInto('Name', 'Dana Reyes');
    await typeInto('Email', 'dana@example.com');
    await act(async () => { container.querySelector('form.ac-getbp')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockSave.mock.calls[0].slice(0, 4)).toEqual([SID, 'logistics.k2', SELECTED.inputs, { name: 'Dana Reyes', email: 'dana@example.com' }]);
    expect(typeof mockSave.mock.calls[0][4]).toBe('string');
    expect(container.querySelector('.ac-bplink')?.getAttribute('href')).toBe(`${window.location.origin}/ali/b/tok00000000000000000000000000001`);
    expect(container.querySelector('.ac-getbp')?.textContent).toContain('We sent the link to your email.');
  });

  it('the visitor\'s own problem has no library key, so its "Get my AI Blueprint" still reaches Ali through Exchange', async () => {
    await toList();
    await click(byText('button', 'I have a different problem'));
    await act(async () => {
      const el = container.querySelector('input[aria-label="Describe your problem"]') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, 'late invoices');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { container.querySelector('.ac-otherbox')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await click(container.querySelectorAll('.ac-opp')[0]);
    await click(byText('button', 'Get my AI Blueprint'));
    expect(mockSave).not.toHaveBeenCalled();
    expect((sheet()?.querySelector('.ac-form textarea') as HTMLTextAreaElement).value)
      .toBe('We run 50 trucks.\n\nPlease send me my AI Blueprint for: Late invoices (30 requests a week, 30 minutes each, at $30 an hour)');
  });

  // SC9.4 (R5_DESIGN_NOTE.md D7): "Build this with Ali" is the account: sign-up when signed out, the claim when signed in.
  it('SC9.4: signed out, "Build this with Ali" opens the sign-up form at once, not Exchange', async () => {
    mockLive.mockReturnValue(false);
    mockSelect.mockResolvedValue(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    const build = byText('button', 'Build this with Ali')!;
    expect(build.getAttribute('aria-expanded')).toBe('false');
    await click(build);
    expect(build.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('form[aria-label="Create my account"]')).not.toBeNull();
    expect(sheet()).toBeNull();
  });

  it('SC9.4: signed in, "Build this with Ali" goes to the claim for this visit (then the AI project)', async () => {
    mockLive.mockReturnValue(true);
    mockSelect.mockResolvedValue(SELECTED);
    await toList(true);
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('button', 'Build this with Ali'));
    expect(container.querySelector('[data-testid="claim"]')).not.toBeNull();
    expect(container.querySelector('form[aria-label="Create my account"]')).toBeNull();
  });

  it('SC9.4: signed in, the button never offers the sign-up form (it is not an expandable button)', async () => {
    mockLive.mockReturnValue(true);
    mockSelect.mockResolvedValue(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    const build = byText('button', 'Build this with Ali')!;
    expect(build.hasAttribute('aria-expanded')).toBe(false);
    await click(build);
    expect(container.querySelector('form[aria-label="Create my account"]')).toBeNull();
  });

  it('SC9.4: an admin\'s read-only View-as tab is not signed in here: the sign-up form, never the claim', async () => {
    mockLive.mockReturnValue(true);
    mockViewAs.mockReturnValue(true);
    mockSelect.mockResolvedValue(SELECTED);
    await toList(true);
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('button', 'Build this with Ali'));
    expect(container.querySelector('[data-testid="claim"]')).toBeNull();
    expect(container.querySelector('form[aria-label="Create my account"]')).not.toBeNull();
    mockViewAs.mockReturnValue(false);
  });

});
