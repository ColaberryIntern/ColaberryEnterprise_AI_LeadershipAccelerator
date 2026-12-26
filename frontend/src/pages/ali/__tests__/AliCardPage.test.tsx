/**
 * SC2.1: /ali as a visitor sees it on a phone (390 px). The API is mocked; the content is the backend's own
 * (backend/src/services/synapseConnect/cardContent.ts), copied in shape below. Pixel fit at 390 x 760 is measured in a
 * real browser by the ticket's screenshot check; jsdom has no layout, so these tests pin structure and behavior.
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

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AliCardPage from '../AliCardPage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const action = (label: string, extra: Record<string, unknown>) => ({ label, primary: true, ...extra });
const CARD = {
  identity: { name: 'Ali Muwwakkil', initials: 'AM', role: 'Managing Director and Forward Deployed Engineer', statement: 'I build AI systems.', linkedin_url: 'https://www.linkedin.com/in/ali-muwwakkil-6278992b/', portrait_url: null },
  status: 'AI systems online',
  tiles_heading: 'How can I help you?',
  tiles: [
    { key: 'business', icon: 'ri-building-line', label: 'AI for your business', hint: 'h' },
    { key: 'fde', icon: 'ri-graduation-cap-line', label: 'Become an FDE', hint: 'h' },
    { key: 'speak', icon: 'ri-mic-2-line', label: 'Book me to speak', hint: 'h' },
    { key: 'train', icon: 'ri-team-line', label: 'Train your team', hint: 'h' },
    { key: 'built', icon: 'ri-stack-line', label: "See what we've built", hint: 'h' },
    { key: 'partner', icon: 'ri-shake-hands-line', label: 'Partner with me', hint: 'h' },
  ],
  panels: {
    fde: { title: 'Become a Forward Deployed Engineer', sub: 's', path: ['Open House', 'Live AI build'], actions: [action('Reserve my seat', { href: '/open-house?utm_source=business_card' }), { label: 'Explore FDE training', primary: false, href: 'https://training.colaberry.com/' }] },
    speak: { title: 'Book Ali to speak', sub: 's', formats: ['Keynotes', 'Panels', 'Workshops'], talks: [{ title: 'Get Your Mondays Back', audience: 'Professionals' }], actions: [action('Invite Ali to speak', { interest: 'speaking' })] },
    train: { title: 'Train your team', sub: 's', programs: ['Executive AI strategy'], actions: [action('Design training for my team', { interest: 'training' })] },
    built: { title: "See what we've built", sub: 's', actions: [{ label: 'Browse all stories', primary: false, href: '/proof' }] },
    partner: { title: 'Partner with me', sub: 's', kinds: ['Joint ventures', 'Government contracting'], actions: [action('Start the conversation', { interest: 'partnership' })] },
    exchange: { title: "Let's stay connected", sub: 's' },
  },
  question: { title: 'What could AI do for your business?', sub: 's', placeholder: 'p', samples_label: 'Or try one:', samples: [{ label: 'Logistics', text: 'We run 50 trucks.' }], button: 'Show my opportunities' },
  powered_by: 'Powered by Synapse',
};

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

async function render(url = '/ali?s=sum777'): Promise<void> {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[url]}><AliCardPage /></MemoryRouter>);
  });
}
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
const byText = (sel: string, text: string) => Array.from(container.querySelectorAll(sel)).find((e) => e.textContent?.includes(text));
const tile = (key: string) => container.querySelector(`[data-offering="${key}"]`);
const sheet = () => container.querySelector('[role="dialog"]');

describe('first screen', () => {
  it('passes the QR code to the card route and shows identity, the three buttons and six tiles in order', async () => {
    await render();
    expect(mockFetchCard).toHaveBeenCalledWith('sum777');
    expect(container.querySelector('h1')?.textContent).toBe('Ali Muwwakkil');
    expect(container.querySelector('.ac-portrait')?.textContent).toBe('AM');
    const acts = Array.from(container.querySelectorAll('.ac-acts > *'));
    expect(acts.map((a) => a.textContent)).toEqual(['Save', 'LinkedIn', 'Exchange']);
    expect(acts[0].getAttribute('href')).toBe('/api/ali/vcard');
    expect(acts[1].getAttribute('target')).toBe('_blank');
    expect(acts[1].getAttribute('rel')).toBe('noopener noreferrer');
    expect(Array.from(container.querySelectorAll('.ac-tile b')).map((b) => b.textContent)).toEqual(CARD.tiles.map((t) => t.label));
    expect(container.querySelector('.ac-powered')?.textContent).toBe('Powered by Synapse');
  });

  it('no code in the link: the card still loads (the server attributes it to the printed card)', async () => {
    await render('/ali');
    expect(mockFetchCard).toHaveBeenCalledWith(null);
    expect(container.querySelectorAll('.ac-tile')).toHaveLength(6);
  });

  it('flag off (404) shows "Page not found" and no card', async () => {
    mockFetchCard.mockReset().mockRejectedValue({ response: { status: 404 } });
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('Page not found');
    expect(container.querySelector('.ac-tile')).toBeNull();
  });

  it('a failed load offers a retry that loads the card', async () => {
    mockFetchCard.mockReset().mockRejectedValueOnce({ response: { status: 500 } }).mockResolvedValueOnce({ session_id: 'x', card: CARD });
    await render();
    await click(byText('button', 'Try again'));
    expect(container.querySelectorAll('.ac-tile')).toHaveLength(6);
  });
});

describe('panels', () => {
  it.each([
    ['fde', 'Become a Forward Deployed Engineer'],
    ['speak', 'Book Ali to speak'],
    ['train', 'Train your team'],
    ['built', "See what we've built"],
    ['partner', 'Partner with me'],
  ])('%s opens its panel over the card, which asks for no contact details', async (key, title) => {
    await render();
    await click(tile(key));
    expect(sheet()?.getAttribute('aria-modal')).toBe('true');
    expect(sheet()?.querySelector('h2')?.textContent).toBe(title);
    expect(sheet()?.querySelectorAll('input, textarea, select')).toHaveLength(0);
    expect(container.querySelector('main')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('Exchange offers Ali\'s contact first and sends nothing until the visitor taps Exchange (SC2.2a)', async () => {
    await render();
    await click(byText('.ac-acts button', 'Exchange'));
    expect(sheet()?.querySelector('h2')?.textContent).toBe("Let's stay connected");
    expect(byText('[role="dialog"] a', 'Save my contact')?.getAttribute('href')).toBe('/api/ali/vcard');
    expect(sheet()?.querySelector('form.ac-form')).not.toBeNull();
    expect(mockSubmitExchange).not.toHaveBeenCalled();
  });

  it('Exchange submits with the session the card loaded (SC2.2a)', async () => {
    mockSubmitExchange.mockResolvedValue(undefined);
    await render();
    await click(byText('.ac-acts button', 'Exchange'));
    const setValue = (label: string, value: string) => {
      const input = Array.from(container.querySelectorAll('.ac-form label')).find((l) => l.textContent?.startsWith(label))?.querySelector('input') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => { setValue('Name', 'Dana Reyes'); setValue('Email', 'dana@example.com'); });
    await act(async () => { container.querySelector('.ac-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(mockSubmitExchange).toHaveBeenCalledTimes(1);
    expect(mockSubmitExchange.mock.calls[0][0]).toBe('5e550000-0000-4000-8000-000000000001');
  });

  it('"AI for your business" moves focus to the question instead of opening a panel', async () => {
    await render();
    await click(tile('business'));
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('.ac-ask textarea'));
  });

  it('an inquiry action opens Exchange about that interest', async () => {
    await render();
    await click(tile('speak'));
    await click(byText('[role="dialog"] button', 'Invite Ali to speak'));
    expect(sheet()?.getAttribute('data-sheet')).toBe('exchange');
    const pressed = Array.from(sheet()?.querySelectorAll('.ac-chip[aria-pressed="true"]') ?? []).map((b) => b.textContent);
    expect(pressed).toEqual(['Public speaking']);
  });

  it('link actions keep visitors on known pages; the external one opens a new tab', async () => {
    await render();
    await click(tile('fde'));
    expect(byText('[role="dialog"] a', 'Reserve my seat')?.getAttribute('href')).toMatch(/^\/open-house/);
    const ext = byText('[role="dialog"] a', 'Explore FDE training');
    expect(ext?.getAttribute('target')).toBe('_blank');
    expect(ext?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('partnership kinds are chips that toggle', async () => {
    await render();
    await click(tile('partner'));
    const chip = byText('[role="dialog"] .ac-chip', 'Joint ventures');
    expect(chip?.getAttribute('aria-pressed')).toBe('false');
    await click(chip);
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('closing a panel', () => {
  it('returns to the scroll position it was opened from and gives focus back to the tile', async () => {
    await render();
    (window as unknown as { scrollY: number }).scrollY = 640;
    await click(tile('train'));
    (window as unknown as { scrollY: number }).scrollY = 0;
    await click(container.querySelector('.ac-close'));
    expect(sheet()).toBeNull();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
    expect(document.activeElement).toBe(tile('train'));
  });

  it('Escape and the scrim close it too, and moving from a panel to Exchange keeps the first position', async () => {
    await render();
    (window as unknown as { scrollY: number }).scrollY = 300;
    await click(tile('speak'));
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(sheet()).toBeNull();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 300);

    (window as unknown as { scrollY: number }).scrollY = 120;
    await click(tile('partner'));
    await click(byText('[role="dialog"] button', 'Start the conversation'));
    (window as unknown as { scrollY: number }).scrollY = 999;
    await click(container.querySelector('.ac-scrim'));
    expect(scrollTo).toHaveBeenLastCalledWith(0, 120);
    expect(document.activeElement).toBe(tile('partner'));
  });
});

describe('live panel content (SC2.1a)', () => {
  const EVENT = { date_label: 'Mon, Jan 11, 2027', time_label: '6:00 PM CT', format_label: 'Live online event' };
  const STORY = { slug: 'estimates', title: 'Estimates in an hour', standfirst: 'A builder cut estimating time.', organization_label: 'A regional builder', industry: 'construction', url: 'https://enterprise.colaberry.ai/stories/estimates' };

  it('the FDE panel shows the next Open House date line, read when the panel opens', async () => {
    mockFetchOpenHouse.mockResolvedValue(EVENT);
    await render();
    expect(mockFetchOpenHouse).not.toHaveBeenCalled();
    await click(tile('fde'));
    expect(mockFetchOpenHouse).toHaveBeenCalledTimes(1);
    expect(sheet()?.querySelector('.ac-date')?.textContent).toBe('Next Open House: Mon, Jan 11, 2027 · 6:00 PM CT · Live online event');
    expect(sheet()?.textContent).not.toMatch(/\bfree\b/i);
  });

  it.each([
    ['none scheduled', () => mockFetchOpenHouse.mockResolvedValue(null)],
    ['the event source failing', () => mockFetchOpenHouse.mockRejectedValue({ response: { status: 500 } })],
  ])('with %s the FDE panel renders without a date line', async (_name, arrange) => {
    arrange();
    await render();
    await click(tile('fde'));
    expect(sheet()?.querySelector('.ac-date')).toBeNull();
    expect(sheet()?.querySelector('.ac-path')).not.toBeNull();
    expect(byText('[role="dialog"] a', 'Reserve my seat')).toBeTruthy();
  });

  it('the built panel lists published stories, each opening its story page in a new tab', async () => {
    mockFetchStories.mockResolvedValue([STORY]);
    await render();
    await click(tile('built'));
    expect(mockFetchStories).toHaveBeenCalledWith();
    const link = sheet()?.querySelector('.ac-stories a');
    expect(link?.getAttribute('href')).toBe(STORY.url);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.textContent).toContain('Estimates in an hour');
    expect(link?.textContent).toContain('A regional builder');
    expect(byText('[role="dialog"] a', 'Browse all stories')).toBeTruthy();
  });

  it.each([
    ['nothing published', () => mockFetchStories.mockResolvedValue([])],
    ['the read failing', () => mockFetchStories.mockRejectedValue({ response: { status: 500 } })],
  ])('with %s the list hides and "Browse all stories" remains', async (_name, arrange) => {
    arrange();
    await render();
    await click(tile('built'));
    expect(sheet()?.querySelector('.ac-stories')).toBeNull();
    expect(byText('[role="dialog"] a', 'Browse all stories')).toBeTruthy();
  });

  // The `live` guard in CardLiveContent is ordinary effect cleanup; React 18 no longer reports a write to an unmounted
  // component, so this checks only what a visitor could see: closing mid-load leaves no panel and nothing throws.
  it('closing the panel while stories are still loading leaves no panel behind and throws nothing', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    mockFetchStories.mockReturnValue(new Promise((r) => { resolve = r; }));
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await render();
    await click(tile('built'));
    await click(container.querySelector('.ac-close'));
    await act(async () => { resolve([STORY]); });
    expect(sheet()).toBeNull();
    expect(err.mock.calls.some((c) => String(c[0]).includes('unmounted'))).toBe(false);
    err.mockRestore();
  });
});

describe('SC4.1: the business question and "Your opportunities"', () => {
  const SID = '5e550000-0000-4000-8000-000000000001';
  const opp = (rank: number, title: string, tag: 'mentioned' | 'common') => ({
    rank, key: `logistics.k${rank}`, title, blurb: 'b', tag, tag_label: tag === 'mentioned' ? 'You mentioned this' : 'Common in your industry',
    quote: tag === 'mentioned' ? '50 trucks' : null, range: { low: 27000, high: 53000 }, unit: 'loads',
  });
  const RESULT = {
    profile: { industry_id: 'logistics', industry_name: 'Logistics', size: '50 trucks', place: null },
    opportunities: [opp(1, 'Dispatch', 'mentioned'), opp(2, 'Proof of delivery', 'common'), opp(3, 'Driver logs', 'common')],
  };
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  });
  async function askWith(text: string): Promise<void> {
    await act(async () => {
      const ta = container.querySelector('.ac-ask textarea') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(ta, text);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(byText('.ac-ask button', 'Show my opportunities'));
  }
  const cardMain = () => container.querySelector('main.ac-main') as HTMLElement;

  it('sends the trimmed words with this visit\'s session and shows three opportunities in place of the card', async () => {
    mockSubmitAnswer.mockResolvedValue(RESULT);
    await render();
    await askWith('  We run 50 trucks.  ');
    expect(mockSubmitAnswer).toHaveBeenCalledTimes(1);
    expect(mockSubmitAnswer.mock.calls[0][0]).toBe(SID);
    expect(mockSubmitAnswer.mock.calls[0][1]).toBe('We run 50 trucks.');
    expect(typeof mockSubmitAnswer.mock.calls[0][2]).toBe('string');
    expect(cardMain().hidden).toBe(true);
    expect(Array.from(container.querySelectorAll('.ac-opp b')).map((b) => b.textContent)).toEqual(['Dispatch', 'Proof of delivery', 'Driver logs']);
    expect(container.querySelector('.ac-heard mark')?.textContent).toBe('50 trucks');
    expect(sheet()).toBeNull();
  });

  it('an empty box sends nothing', async () => {
    await render();
    await askWith('   ');
    expect(mockSubmitAnswer).not.toHaveBeenCalled();
    expect(cardMain().hidden).toBe(false);
  });

  it('Back returns to the card with the words still in the box', async () => {
    mockSubmitAnswer.mockResolvedValue(RESULT);
    await render();
    await askWith('We run 50 trucks.');
    await click(byText('button', 'Back'));
    expect(cardMain().hidden).toBe(false);
    expect(container.querySelector('.ac-opps-view')).toBeNull();
    expect((container.querySelector('.ac-ask textarea') as HTMLTextAreaElement).value).toBe('We run 50 trucks.');
    expect(document.activeElement).toBe(container.querySelector('.ac-ask textarea'));
  });

  it('a failed read offers Try again, and "Send it to Ali instead" opens Exchange carrying the words', async () => {
    mockSubmitAnswer.mockRejectedValueOnce({ response: { status: 500 } }).mockResolvedValueOnce(RESULT);
    await render();
    await askWith('We run 50 trucks.');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not go through. Try again.');
    await click(byText('button', 'Send it to Ali instead'));
    const pressed = Array.from(sheet()?.querySelectorAll('.ac-chip[aria-pressed="true"]') ?? []).map((b) => b.textContent);
    expect(pressed).toEqual(['AI for my business']);
    expect((sheet()?.querySelector('.ac-form textarea') as HTMLTextAreaElement).value).toBe('We run 50 trucks.');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await click(byText('button', 'Try again'));
    expect(mockSubmitAnswer).toHaveBeenCalledTimes(2);
    expect(mockSubmitAnswer.mock.calls[1][1]).toBe('We run 50 trucks.');
    expect(container.querySelectorAll('.ac-opp')).toHaveLength(3);
  });

  it('a late reply to the first question never shows under the second', async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    mockSubmitAnswer.mockImplementation(() => new Promise((r) => { resolvers.push(r); }));
    const SECOND = { ...RESULT, opportunities: [opp(1, 'Second A', 'mentioned'), opp(2, 'Second B', 'common'), opp(3, 'Second C', 'common')] };
    await render();
    await askWith('We run 50 trucks.');
    await click(byText('button', 'Back'));
    await askWith('We run 80 trucks.');
    await act(async () => { resolvers[0](RESULT); });
    expect(container.querySelector('.ac-opp')).toBeNull();
    expect(container.querySelector('.ac-found h2')?.textContent).toBe('Reading your business');
    expect(container.querySelector('.ac-heard')?.textContent).toBe('We run 80 trucks.');
    await act(async () => { resolvers[1](SECOND); });
    expect(Array.from(container.querySelectorAll('.ac-opp b')).map((b) => b.textContent)).toEqual(['Second A', 'Second B', 'Second C']);
  });

  it('a late failure of the first question never shows an error under the second', async () => {
    const settle: Array<{ ok: (v: unknown) => void; fail: (e: unknown) => void }> = [];
    mockSubmitAnswer.mockImplementation(() => new Promise((ok, fail) => { settle.push({ ok, fail }); }));
    await render();
    await askWith('We run 50 trucks.');
    await click(byText('button', 'Back'));
    await askWith('We run 80 trucks.');
    await act(async () => { settle[0].fail({ response: { status: 500 } }); });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { settle[1].ok(RESULT); });
    expect(container.querySelectorAll('.ac-opp')).toHaveLength(3);
  });

  it('the examples row fills the box', async () => {
    await render();
    await click(byText('.ac-samples .ac-chip', 'Logistics'));
    expect((container.querySelector('.ac-ask textarea') as HTMLTextAreaElement).value).toBe('We run 50 trucks.');
  });
});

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
  async function toList(): Promise<void> {
    await render();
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

  it('"Build this with Ali" reaches Ali with the words, the pick and the numbers (the handoff is a later release)', async () => {
    mockSelect.mockResolvedValue(SELECTED);
    await toList();
    await click(container.querySelectorAll('.ac-opp')[1]);
    await click(byText('button', 'Build this with Ali'));
    expect((sheet()?.querySelector('.ac-form textarea') as HTMLTextAreaElement).value)
      .toBe('We run 50 trucks.\n\nI would like to build this with Ali: Proof of delivery (60 loads a week, 45 minutes each, at $30 an hour)');
  });
});
