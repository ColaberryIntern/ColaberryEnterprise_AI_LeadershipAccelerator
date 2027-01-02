import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import AdminCardPerformancePage from '../AdminCardPerformancePage';
import { getCardPerformance, setSourceCost } from '../../../services/cardPerformanceApi';
import { emptyReport, liveReport, packReport } from '../cardPerformance/__fixtures__/cardPerformanceReport';

// No @testing-library in this repo: react-dom/client + act, as AdminToolsPage.test.tsx does.
jest.mock('../../../services/cardPerformanceApi', () => ({
  ...jest.requireActual('../../../services/cardPerformanceApi'),
  getCardPerformance: jest.fn(),
  setSourceCost: jest.fn(),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const getMock = getCardPerformance as jest.Mock;
const costMock = setSourceCost as jest.Mock;

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
}

async function renderPage(url = '/admin/card-performance') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[url]}><AdminCardPerformancePage /></MemoryRouter>);
  });
  await flush();
}

const text = () => container.textContent ?? '';
const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
const panels = () => Array.from(container.querySelectorAll<HTMLElement>('section.cperf-panel, .cperf-k2'));
async function click(el: HTMLElement) {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
}

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
  jest.clearAllMocks();
});

describe('AdminCardPerformancePage', () => {
  it('real data: renders live KPIs and tables, with no sample tags anywhere', async () => {
    getMock.mockResolvedValue(liveReport());
    await renderPage();
    expect(getMock).toHaveBeenCalledWith(30, null);
    expect(text()).toContain('How the card is performing');
    expect(text()).toContain('18 unique devices');
    expect(text()).toContain('Plano office park run');
    expect(text()).toContain('Real Person');
    expect(text()).toContain('What this cannot tell you');
    expect(text()).toContain('51build and test visits left out');
    expect(text()).toContain('7scanner visits excluded');
    expect(container.querySelector('.cperf-sample')).toBeNull();
    expect(text()).not.toContain('Sample data');
    expect(text()).not.toContain('No outside scans yet');
  });

  it('SP2.3: By pack and By partner sections, and Pack and Partner columns on the sources table', async () => {
    getMock.mockResolvedValue(packReport());
    await renderPage();
    const section = (title: string) => container.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
    expect(section('By pack')?.textContent).toContain('Sample industry');
    expect(section('By pack')?.textContent).toContain('Tried the demo');
    const partners = section('By partner')?.textContent ?? '';
    expect(partners).toContain('Sample Partner');
    expect(partners).toContain('$12.34');
    expect(partners).toContain('None recorded');
    const heads = Array.from(section('By source')?.querySelectorAll('th') ?? []).map((th) => th.textContent);
    expect(heads.slice(0, 3)).toEqual(['Source', 'Pack', 'Partner']);
  });

  it('SP2.3: with no pack or partner source, the sources table keeps its approved columns and the new sections say so', async () => {
    getMock.mockResolvedValue(liveReport());
    await renderPage();
    const heads = Array.from(container.querySelector('section[aria-label="By source"]')?.querySelectorAll('th') ?? []).map((th) => th.textContent);
    expect(heads).not.toContain('Pack');
    expect(text()).toContain('No Solution Pack is live or has activity in this window.');
    expect(text()).toContain('No referral partner has a pack link yet.');
  });

  it('zero live visits: opens the sample preview with the banner, and every sample panel is tagged', async () => {
    getMock.mockResolvedValue(emptyReport());
    await renderPage();
    expect(text()).toContain('No outside scans yet. This preview shows how the page will look; every number below is sample data.');
    expect(text()).toContain('Sample: $16.90 back for every $1 spent.');
    const sample = panels().filter((p) => p.classList.contains('cperf-sample'));
    expect(sample.length).toBeGreaterThanOrEqual(15);
    for (const p of sample) expect(p.querySelector('.cperf-sample-tag')?.textContent).toBe('Sample data');
    // The live panels are never mixed with sample data: they carry no tag and show real counts.
    const live = panels().filter((p) => !p.classList.contains('cperf-sample'));
    expect(live.map((p) => p.getAttribute('aria-label'))).toEqual(['Where we are today (real numbers)', 'What this cannot tell you']);
    expect(live[0].textContent).toContain('51build and test visits left out');
    expect(live[0].textContent).toContain('7scanner visits excluded');
  });

  it('the toggle switches between sample and real numbers', async () => {
    getMock.mockResolvedValue(emptyReport());
    await renderPage();
    await click(button('Real numbers'));
    expect(container.querySelector('.cperf-sample')).toBeNull();
    expect(text()).toContain('No outside visits in the last 30 days.');
    await click(button('Sample preview'));
    expect(container.querySelector('.cperf-sample')).not.toBeNull();
  });

  it('the 7 / 30 / 90 switch asks the API for that window', async () => {
    getMock.mockResolvedValue(liveReport());
    await renderPage();
    await click(button('7 days'));
    expect(getMock).toHaveBeenLastCalledWith(7, null);
    expect(button('7 days').getAttribute('aria-pressed')).toBe('true');
    await click(button('90 days'));
    expect(getMock).toHaveBeenLastCalledWith(90, null);
  });

  it('a source filter in the URL scopes the request and does not fall back to the sample', async () => {
    getMock.mockResolvedValue(emptyReport({ scope: { source: 'linkedin' } }));
    await renderPage('/admin/card-performance?source=linkedin&days=90');
    expect(getMock).toHaveBeenCalledWith(90, 'linkedin');
    expect(text()).toContain("Ali's card · LinkedIn · last 90 days");
    expect(container.querySelector('.cperf-sample')).toBeNull();
  });

  it('an unknown source or a failure shows a clear error with a retry', async () => {
    getMock.mockRejectedValueOnce({ response: { status: 400, data: { error_class: 'UnknownSource' } } });
    await renderPage('/admin/card-performance?source=nope');
    expect(text()).toContain('That source does not exist.');
    getMock.mockResolvedValueOnce(liveReport());
    await click(button('Try again'));
    expect(text()).toContain('18 unique devices');
  });

  it('Add cost saves whole cents and reloads; a negative amount never reaches the API', async () => {
    getMock.mockResolvedValue(liveReport());
    costMock.mockResolvedValue({ source_id: 's2', cost_cents: 12550 });
    await renderPage();
    await click(container.querySelector('button[aria-label="Add cost for LinkedIn"]') as HTMLElement);
    const input = container.querySelector('#cost-LinkedIn') as HTMLInputElement;
    const setValue = (v: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    setValue('-5');
    await click(button('Save'));
    expect(costMock).not.toHaveBeenCalled();
    expect(text()).toContain('Enter a dollar amount of 0 or more.');
    setValue('125.5');
    await click(button('Save'));
    expect(costMock).toHaveBeenCalledWith('s2', 12550);
    expect(getMock).toHaveBeenCalledTimes(2);
  });

  it('narrow screens (390px): tables sit in sideways scrollers, charts scale by viewBox, the legend is visible text', async () => {
    window.innerWidth = 390;
    getMock.mockResolvedValue(liveReport());
    await renderPage();
    for (const t of Array.from(container.querySelectorAll('table'))) expect(t.parentElement?.classList.contains('cperf-scroll')).toBe(true);
    for (const svg of Array.from(container.querySelectorAll('svg.cperf-chart'))) {
      expect(svg.getAttribute('width')).toBe('100%');
      expect(svg.getAttribute('viewBox')).toMatch(/^0 0 700 \d+$/);
    }
    expect(text()).toContain('Visits (left axis)');
    expect(text()).toContain('Lead rate % (right axis)');
    expect(container.querySelector('[title]')).toBeNull();
  });
});
