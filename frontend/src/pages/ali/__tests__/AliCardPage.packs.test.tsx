/**
 * SP2.1: live Solution Packs on /ali. Gold-star options on the card and above the opportunities; opening one records
 * pack_option_open and runs the pack's demo inside the card on the card's own session. No packs: the card is unchanged.
 * The card API, the pack API and the tap sender are mocked.
 */
const mockFetchCard = jest.fn();
const mockSubmitAnswer = jest.fn();
jest.mock('../../../services/aliCardApi', () => ({
  submitExchange: async () => ({ shared: true }),
  submitAnswer: (...a: unknown[]) => mockSubmitAnswer(...a),
  selectOpportunity: jest.fn(),
  saveBlueprint: async () => ({}),
  MAX_ANSWER_CHARS: 2000,
  errorMessageOf: () => null,
  fetchCard: (...a: unknown[]) => mockFetchCard(...a),
  fetchStories: async () => [],
  fetchOpenHouse: async () => null,
  statusOf: () => 0,
}));
const mockFetchPackForCard = jest.fn();
const mockStartDemo = jest.fn();
jest.mock('../../../services/solutionPackApi', () => ({
  fetchPackForCard: (...a: unknown[]) => mockFetchPackForCard(...a),
  startDemo: (...a: unknown[]) => mockStartDemo(...a),
  sendMessage: jest.fn(),
  fetchSummary: jest.fn(),
  shareLead: jest.fn(),
  MAX_MESSAGE_CHARS: 500,
  errorText: (_e: unknown, f = 'x') => f,
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
}));
const mockTap = jest.fn();
jest.mock('../../../services/aliCardTaps', () => ({
  createTapSender: () => ({ tap: (...t: unknown[]) => mockTap(...t), flush: async () => undefined, flushOnHide: () => undefined, dispose: () => undefined }),
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AliCardPage from '../AliCardPage';
import { CARD } from '../__fixtures__/aliCard';
import { PACK_TAG, PACKS_HEADING } from '../../../components/ali/PackOptions';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = '5e550000-0000-4000-8000-000000000001';
const PACKS = [
  { slug: 'insurance-agencies', industry: 'insurance agency', headline: 'Example headline one', tagline: 'Example promise one' },
  { slug: 'med-spas', industry: 'med spa', headline: 'Example headline two', tagline: 'Example promise two' },
];
const PUBLIC_PACK = {
  slug: 'insurance-agencies', status: 'live' as const, industry: 'insurance agency',
  names: { card_label: 'Example label', card_tag: 'TRY IT LIVE', promise: 'Example promise one' },
  job: { summary: 'Example', steps: ['a'] },
  try_it_form: [
    { key: 'agency' as const, label: 'Agency name', required: true, notes: '' },
    { key: 'agent_first_name' as const, label: 'Agent first name', required: true, notes: '' },
    { key: 'persona' as const, label: 'Agent persona', required: true, notes: '' },
  ],
  personas: [{ key: 'alex', name: 'Alex', tone: 'warm', voice: 'female', languages: ['en'] }],
  lines: [],
  flyer: { kicker: 'k', headline: 'Example headline one', steps: ['One', 'Two', 'Three'], what_you_get: ['A'], price_line: '', fine_print: '' },
  sample_phone: null,
};
const RESULT = {
  profile: { industry_id: 'logistics', industry_name: 'Logistics', size: null, place: null },
  opportunities: [1, 2, 3].map((rank) => ({ rank, key: `logistics.k${rank}`, title: `Idea ${rank}`, blurb: 'b', tag: 'common', tag_label: 'Common in your industry', quote: null, range: { low: 27000, high: 53000 }, unit: 'loads' })),
};

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  jest.clearAllMocks();
  mockFetchCard.mockResolvedValue({ session_id: SID, card: CARD, solution_packs: PACKS });
  mockFetchPackForCard.mockResolvedValue({ session_id: SID, preview: false, turns_max: 12, pack: PUBLIC_PACK });
  mockSubmitAnswer.mockResolvedValue(RESULT);
  container = document.createElement('div');
  document.body.appendChild(container);
  window.scrollTo = jest.fn() as unknown as typeof window.scrollTo;
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => { cb(0); return 0; }) as typeof window.requestAnimationFrame;
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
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
const main = () => container.querySelector('main.ac-main') as HTMLElement;
const packButtons = (scope: ParentNode = container) => Array.from(scope.querySelectorAll('.ac-opp-pack'));
const names = (): Array<[string, string | undefined]> => mockTap.mock.calls.map((c) => [c[0], c[1]]);

describe('Solution Packs on the card (SP2.1)', () => {
  it('no live pack: no pack section, the card is unchanged', async () => {
    mockFetchCard.mockResolvedValue({ session_id: SID, card: CARD, solution_packs: [] });
    await render();
    expect(container.querySelector('.ac-packs')).toBeNull();
    mockFetchCard.mockResolvedValue({ session_id: SID, card: CARD });
    act(() => { root?.unmount(); });
    await render();
    expect(container.querySelector('.ac-packs')).toBeNull();
  });

  it('live packs show as gold-star options in order, with the words, not only the star', async () => {
    await render();
    const section = main().querySelector('.ac-packs') as HTMLElement;
    expect(section.getAttribute('aria-label')).toBe(PACKS_HEADING);
    expect(packButtons(section).map((b) => b.querySelector('b')?.textContent)).toEqual(['Example headline one', 'Example headline two']);
    expect(packButtons(section)[0].textContent).toContain(PACK_TAG);
    expect(section.querySelectorAll('.ri-star-fill').length).toBeGreaterThan(0);
    // Above the business question, so a visitor who never asks still sees them.
    const ask = container.querySelector('.ac-ask') as HTMLElement;
    expect(section.compareDocumentPosition(ask)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('opening a pack records pack_option_open and runs the demo inside the card on the card session', async () => {
    await render();
    await click(packButtons(main())[0]);
    expect(names()).toContainEqual(['pack_option_open', 'insurance-agencies']);
    expect(mockFetchPackForCard).toHaveBeenCalledWith('insurance-agencies', 'card', SID);
    expect(main().hidden).toBe(true);
    const demo = container.querySelector('[aria-label="Solution Pack demo"]') as HTMLElement;
    expect(demo.querySelector('.ac-pack-panel h2')?.textContent).toBe('Example headline one');
    expect(demo.querySelector('.sp-form')).not.toBeNull();
    await act(async () => {
      for (const [id, v] of [['sp-agency', 'Sample Agency'], ['sp-agent_first_name', 'Sam']]) {
        const input = demo.querySelector(`#${id}`) as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    mockStartDemo.mockResolvedValue({ turns_max: 12, site_status: 'none', office_hours: null, office_hours_source: null });
    await click(demo.querySelector('.sp-go'));
    expect(mockStartDemo).toHaveBeenCalledTimes(1);
    expect(mockStartDemo.mock.calls[0].slice(0, 2)).toEqual(['insurance-agencies', SID]);
    expect(demo.querySelector('.sp-chat')).not.toBeNull();
  });

  it('Back returns to the card', async () => {
    await render();
    await click(packButtons(main())[1]);
    await click(container.querySelector('[aria-label="Solution Pack demo"] .ac-back'));
    expect(main().hidden).toBe(false);
    expect(container.querySelector('[aria-label="Solution Pack demo"]')).toBeNull();
    expect(names()).toContainEqual(['back', undefined]);
  });

  it('packs rank above the analyzed opportunities, and Back from a pack returns to the list', async () => {
    await render();
    await act(async () => {
      const ta = container.querySelector('.ac-ask textarea') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(ta, 'We run 50 trucks.');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(Array.from(container.querySelectorAll('.ac-ask button')).find((b) => b.textContent?.includes('Show my opportunities')));
    const list = container.querySelector('.ac-opps-view') as HTMLElement;
    const all = Array.from(list.querySelectorAll('.ac-opp'));
    expect(all.map((b) => b.getAttribute('data-tag'))).toEqual(['pack', 'pack', 'common', 'common', 'common']);
    await click(packButtons(list)[0]);
    expect(names()).toContainEqual(['pack_option_open', 'insurance-agencies']);
    await click(container.querySelector('[aria-label="Solution Pack demo"] .ac-back'));
    expect((list.parentElement as HTMLElement).hidden).toBe(false);
  });

  it('a pack that is no longer live says so; a failed read can be retried', async () => {
    mockFetchPackForCard.mockRejectedValueOnce({ response: { status: 404 } });
    await render();
    await click(packButtons(main())[0]);
    expect(container.textContent).toContain('This demo is not available right now.');
    await click(container.querySelector('[aria-label="Solution Pack demo"] .ac-back'));
    mockFetchPackForCard.mockRejectedValueOnce({ response: { status: 500 } });
    await click(packButtons(main())[0]);
    expect(container.textContent).toContain('The demo did not load.');
    await click(Array.from(container.querySelectorAll('[aria-label="Solution Pack demo"] .ac-btn')).find((b) => b.textContent === 'Try again'));
    expect(container.querySelector('.ac-pack-panel')).not.toBeNull();
  });
});
