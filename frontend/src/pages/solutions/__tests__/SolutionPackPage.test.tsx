const mockFetchPack = jest.fn();
const mockStart = jest.fn();
jest.mock('../../../services/solutionPackApi', () => ({
  fetchPack: (...a: unknown[]) => mockFetchPack(...a),
  startDemo: (...a: unknown[]) => mockStart(...a),
  sendMessage: jest.fn(),
  fetchSummary: jest.fn(),
  shareLead: jest.fn(),
  MAX_MESSAGE_CHARS: 500,
  errorText: (_e: unknown, f = 'x') => f,
  statusOf: (e: { response?: { status?: number } }) => e?.response?.status ?? 0,
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SolutionPackPage from '../SolutionPackPage';
import { missingOf, toBody } from '../TryItForm';

/** SP1.2: the try-it page's states (not available, preview, live) and its form. The API is mocked. */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pack = {
  slug: 'insurance', status: 'live' as const, industry: 'insurance agency',
  names: { card_label: 'Example label', card_tag: 'TRY IT LIVE', promise: 'Example promise' },
  job: { summary: 'Example', steps: ['a'] },
  try_it_form: [
    { key: 'agency' as const, label: 'Agency name', required: true, notes: '' },
    { key: 'agent_first_name' as const, label: 'Agent first name', required: true, notes: '' },
    { key: 'lines' as const, label: 'Lines written', required: false, notes: '' },
    { key: 'persona' as const, label: 'Agent persona', required: true, notes: '' },
  ],
  personas: [{ key: 'alex', name: 'Alex', tone: 'warm', voice: 'female', languages: ['en'] }],
  lines: [{ key: 'auto', label: 'Auto' }, { key: 'home', label: 'Home' }],
  flyer: { kicker: 'k', headline: 'Example headline', steps: ['One', 'Two', 'Three'], what_you_get: ['A'], price_line: '', fine_print: '' },
  sample_phone: null,
  call_available: false,
};

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); mockFetchPack.mockReset(); mockStart.mockReset(); });
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove()); });

async function render(url = '/solutions/insurance?s=c1x') {
  await act(async () => {
    root = createRoot(container);
    root.render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/solutions/:slug" element={<SolutionPackPage />} /></Routes></MemoryRouter>);
  });
}
const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;

describe('SolutionPackPage', () => {
  it('a draft (404 to the public) shows "not available" and is noindex', async () => {
    mockFetchPack.mockRejectedValue({ response: { status: 404 } });
    await render();
    expect(container.textContent).toContain('This demo is not available.');
    expect(robots()).toBe('noindex, nofollow');
    expect(mockFetchPack).toHaveBeenCalledWith('insurance', 'c1x');
  });

  it('an admin preview is labeled and noindex', async () => {
    mockFetchPack.mockResolvedValue({ session_id: 's1', preview: true, turns_max: 12, pack: { ...pack, status: 'draft' } });
    await render();
    expect(container.textContent).toMatch(/Preview: this pack is a draft/);
    expect(robots()).toBe('noindex, nofollow');
  });

  it('a live pack shows the form in the pack order, no price line or sample phone when empty, and is indexable', async () => {
    mockFetchPack.mockResolvedValue({ session_id: 's1', preview: false, turns_max: 12, pack });
    await render();
    expect(robots()).toBeNull();
    const labels = [...container.querySelectorAll('.sp-label')].map((l) => l.textContent?.replace(/\s*\*|\s*\(optional\)/g, '').trim());
    expect(labels).toEqual(['Agency name', 'Agent first name', 'Lines written', 'Agent persona']);
    expect(container.querySelector('.sp-price')).toBeNull();
    expect(container.querySelector('.sp-phone')).toBeNull();
  });

  it('a missing required field stops the start without a call', async () => {
    mockFetchPack.mockResolvedValue({ session_id: 's1', preview: false, turns_max: 12, pack });
    await render();
    await act(async () => { (container.querySelector('.sp-go') as HTMLButtonElement).click(); });
    expect(mockStart).not.toHaveBeenCalled();
    expect(container.textContent).toMatch(/Please fill in: Agency name, Agent first name/);
  });

  it('SP2.1 extraction: a filled form starts the demo on the page session and shows the chat', async () => {
    mockFetchPack.mockResolvedValue({ session_id: 's1', preview: false, turns_max: 12, pack });
    mockStart.mockResolvedValue({ turns_max: 12, site_status: 'none', office_hours: null, office_hours_source: null });
    await render();
    expect(container.querySelector('[aria-label="Set up your demo"] h2')?.textContent).toBe('Set it up for your business');
    await act(async () => {
      for (const [id, v] of [['sp-agency', 'Sample Agency'], ['sp-agent_first_name', 'Sam']]) {
        const input = container.querySelector(`#${id}`) as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await act(async () => { (container.querySelector('.sp-go') as HTMLButtonElement).click(); });
    expect(mockStart).toHaveBeenCalledWith('insurance', 's1', expect.objectContaining({ agency: 'Sample Agency', agent_first_name: 'Sam', persona: 'alex' }));
    expect(container.querySelector('.sp-chat')).not.toBeNull();
    expect(container.querySelector('.sp-form')).toBeNull();
  });
});

describe('TryItForm helpers', () => {
  it('builds the body, dropping empty optional fields', () => {
    expect(toBody({ text: { agency: ' A ', agent_first_name: 'S', city: 'C', website: '' }, lines: ['auto'], persona: 'alex' }))
      .toEqual({ agency: 'A', agent_first_name: 'S', city: 'C', lines: ['auto'], persona: 'alex', website: undefined, office_hours: undefined, summary_email: undefined });
    expect(missingOf(pack, { text: { agency: 'A', agent_first_name: 'S' }, lines: [], persona: 'alex' })).toEqual([]);
  });
});
