/**
 * SC6.5: /ali/p/:token, the card Ali prepared for one contact. The API is mocked (the contract lives in
 * backend/src/routes/__tests__/aliPersonalCardRoutes.test.ts); AliCardPage is replaced by a marker so "shows the
 * standard card" is visible without the card's own requests. The real AiBlueprint renders. Invented people only.
 */
const mockFetch = jest.fn();
const mockShare = jest.fn();
jest.mock('../../../services/aliPersonalCardApi', () => ({
  ...jest.requireActual('../../../services/aliPersonalCardApi'),
  fetchPersonalCard: (...a: unknown[]) => mockFetch(...a),
  setSharing: (...a: unknown[]) => mockShare(...a),
}));
jest.mock('../AliCardPage', () => function StandardCard() { return <div data-testid="standard-card">card</div>; });

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AliPersonalCardPage, { DISCLOSURE, SWITCH_FAILED } from '../AliPersonalCardPage';
import type { PersonalCard } from '../../../services/aliPersonalCardApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = 'P'.repeat(22);
const blueprint = (key: string, title: string) => ({
  key, title, unit: 'orders', blurb: 'b', incoming: 'A change arrives',
  ai_roles: ['R1', 'R2', 'R3', 'R4'], ai_verbs: ['Read it', 'Price it', 'Draft it', 'Chase it'], outputs: ['o1', 'o2', 'o3', 'o4'],
  human_gates: ['Approve the price', 'Approve what goes out'], inputs: { perWeek: 20, minutesEach: 40, hourlyRate: 30, recovery: 0.7 },
});
const CARD: PersonalCard = {
  card: {
    firstName: 'Jordan', greeting: 'Great meeting you, Jordan.', intro: 'I enjoyed our conversation at the Plano Builders Breakfast. I put together a few ideas for how AI could help Brightline Tile Co.',
    company: 'Brightline Tile Co', metAt: 'the Plano Builders Breakfast', industryName: 'Construction',
    opportunities: [
      { key: 'construction.change_order_capture', title: 'Change order capture', blurb: 'Catch scope changes before they cost you.', tag: 'We talked about this' },
      { key: 'construction.bid_leveling', title: 'Bid leveling', blurb: 'Compare bids line by line.', tag: 'Common in construction' },
    ],
    moreWays: [{ offering: 'training', label: 'Corporate training', reason: 'You asked about this' }],
    preparedBy: 'Prepared by Ali Muwwakkil, Colaberry',
  },
  share: true, expires_at: '2027-05-19T15:00:00.000Z',
  blueprints: [blueprint('construction.change_order_capture', 'Change order capture'), blueprint('construction.bid_leveling', 'Bid leveling')],
};
const httpError = (status: number) => Object.assign(new Error(String(status)), { response: { status } });

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  jest.clearAllMocks();
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(token = TOKEN): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={[`/ali/p/${token}`]}>
        <Routes>
          <Route path="/ali/p/:token" element={<AliPersonalCardPage />} />
          <Route path="/ali" element={<div data-testid="card-route">card route</div>} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const text = () => container.textContent ?? '';
const byText = (sel: string, t: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(t)) as HTMLElement | undefined;
const click = async (el: HTMLElement | undefined | null) => { if (!el) throw new Error('not found'); await act(async () => { el.click(); }); await act(async () => { await Promise.resolve(); }); };
const switchEl = () => container.querySelector('input[role="switch"]') as HTMLInputElement;

describe('/ali/p/:token', () => {
  it('greets them by first name with where they met and their company, lists the opportunities, and says what Ali sees', async () => {
    mockFetch.mockResolvedValue(CARD);
    await render();
    expect(mockFetch).toHaveBeenCalledWith(TOKEN);
    expect(text()).toContain('Great meeting you, Jordan.');
    expect(text()).toContain('the Plano Builders Breakfast');
    expect(text()).toContain('Prepared for Brightline Tile Co');
    expect(text()).toContain('We talked about this');
    expect(text()).toContain('More ways we can work together');
    expect(text()).toContain(DISCLOSURE);
    expect(DISCLOSURE).not.toMatch(/\b(he|his|him|she|her)\b/i);
    expect(switchEl().checked).toBe(true);
    expect(text()).toContain('On');
  });

  it('an opportunity opens the same blueprint with their company in the breadcrumb; back returns to the card', async () => {
    mockFetch.mockResolvedValue(CARD);
    await render();
    await click(byText('button.rc-open', 'Bid leveling'));
    expect(text()).toContain('Brightline Tile Co / Bid leveling');
    expect(container.querySelector('.rc-card')).toBeNull();
    await click(byText('button', 'other opportunities') ?? byText('button', 'Back'));
    expect(container.querySelector('.rc-card')).not.toBeNull();
  });

  it('the switch turns sharing off (Ali then sees only the open) and back on', async () => {
    mockFetch.mockResolvedValue(CARD);
    mockShare.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await render();
    await click(switchEl());
    expect(mockShare).toHaveBeenCalledWith(TOKEN, false);
    expect(switchEl().checked).toBe(false);
    expect(text()).toContain('Off: Ali sees only that you opened this card.');
    await click(switchEl());
    expect(mockShare).toHaveBeenLastCalledWith(TOKEN, true);
    expect(switchEl().checked).toBe(true);
  });

  it('a switch that did not save says so and keeps the old choice', async () => {
    mockFetch.mockResolvedValue(CARD);
    mockShare.mockRejectedValue(httpError(500));
    await render();
    await click(switchEl());
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SWITCH_FAILED);
    expect(switchEl().checked).toBe(true);
  });

  it('an opportunity with no blueprint is not offered', async () => {
    mockFetch.mockResolvedValue({ ...CARD, blueprints: [CARD.blueprints[0]] });
    await render();
    expect(byText('button.rc-open', 'Bid leveling')).toBeUndefined();
    expect(byText('button.rc-open', 'Change order capture')).toBeDefined();
  });

  it('an unknown or lapsed card shows the standard card; a malformed token never reaches the server', async () => {
    mockFetch.mockRejectedValue(httpError(404));
    await render();
    expect(container.querySelector('[data-testid="standard-card"]')).not.toBeNull();
    act(() => root?.unmount()); root = null;
    await render('not-a-token');
    expect(container.querySelector('[data-testid="standard-card"]')).not.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('a malformed link goes straight to the standard card: no loading screen, not even for a moment', async () => {
    const seen: string[] = [];
    // Every node ever added, read from the mutation records (the container's final text would hide a flash).
    const obs = new MutationObserver((records) => { records.forEach((r) => r.addedNodes.forEach((n) => seen.push(n.textContent ?? ''))); });
    obs.observe(container, { childList: true, subtree: true, characterData: true });
    await render('bad');
    obs.disconnect();
    expect(seen.some((t) => t.includes('Loading'))).toBe(false);
    expect(container.querySelector('[data-testid="standard-card"]')).not.toBeNull();
  });

  it('any other failure offers Try again, which loads it', async () => {
    mockFetch.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce(CARD);
    await render();
    expect(text()).toContain('Your card did not load');
    await click(byText('button', 'Try again'));
    expect(text()).toContain('Great meeting you, Jordan.');
  });
});
