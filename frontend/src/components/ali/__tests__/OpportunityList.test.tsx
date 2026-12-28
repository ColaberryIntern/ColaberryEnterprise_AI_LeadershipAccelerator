/**
 * SC4.1: "Your opportunities" as a visitor sees it. The answer route is not called here (the page owns it); the
 * component gets the route's response shape (backend routes/aliSessionRoutes.ts AnswerResponse) directly.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import OpportunityList, { CARD_MS, FACT_MS, FINE_LINE, PAUSE_MS, READING_LINE } from '../OpportunityList';
import type { AnswerResponse, OpportunityCard } from '../../../services/aliCardApi';
import type { ViewCard } from '../../../pages/ali/opportunityView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANSWER = "We're a 35-person construction company in Dallas and estimates take too long.";
const card = (rank: number, over: Partial<OpportunityCard>): OpportunityCard => ({
  rank, key: `construction.k${rank}`, title: `Title ${rank}`, blurb: `Blurb ${rank}`, tag: 'common',
  tag_label: 'Common in your industry', quote: null, range: { low: 27000, high: 53000 }, unit: 'estimates', ...over,
});
const RESULT: AnswerResponse = {
  profile: { industry_id: 'construction', industry_name: 'Construction', size: '35-person', place: 'Dallas' },
  opportunities: [
    card(1, { title: 'Estimates and bids', tag: 'mentioned', tag_label: 'You mentioned this', quote: 'estimates take too long', range: { low: 27000, high: 53000 } }),
    card(2, { title: 'Daily site reports', range: { low: 18000, high: 35000 } }),
    card(3, { title: 'Subcontractor invoices', range: { low: 9000, high: 17000 } }),
  ],
};
const GENERAL: AnswerResponse = {
  profile: { industry_id: 'general', industry_name: null, size: null, place: null },
  opportunities: [card(1, { title: 'Customer emails' }), card(2, { title: 'Scheduling' }), card(3, { title: 'Reporting' })],
};

let container: HTMLDivElement;
let root: Root | null = null;
let reduced = false;
const onPick = jest.fn<void, [ViewCard]>();
const onBack = jest.fn();
const onRetry = jest.fn();
const onSendInstead = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  reduced = false;
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); jest.useRealTimers(); });

async function render(result: AnswerResponse | null, error: string | null = null, answer = ANSWER): Promise<void> {
  await act(async () => {
    root = root ?? createRoot(container);
    root.render(<OpportunityList answer={answer} result={result} error={error} onPick={onPick} onBack={onBack} onRetry={onRetry} onSendInstead={onSendInstead} />);
  });
}
const all = (sel: string) => Array.from(container.querySelectorAll(sel));
const texts = (sel: string) => all(sel).map((e) => e.textContent);
const heading = () => container.querySelector('.ac-found h2')?.textContent;
const byText = (sel: string, t: string) => all(sel).find((e) => e.textContent?.includes(t)) as HTMLElement | undefined;
async function click(el: Element | undefined | null): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
}
async function typeInto(el: HTMLInputElement, v: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function addOwn(v: string): Promise<void> {
  await click(byText('button', 'I have a different problem'));
  await typeInto(container.querySelector('input[aria-label="Describe your problem"]') as HTMLInputElement, v);
  await act(async () => { container.querySelector('.ac-otherbox')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

describe('while the answer is read', () => {
  it('shows the visitor\'s own sentence and what is being read, not a bare spinner', async () => {
    await render(null);
    expect(container.querySelector('.ac-heard')?.textContent).toBe(ANSWER);
    expect(heading()).toBe('Reading your business');
    expect(container.querySelector('.ac-found p')?.textContent).toBe(READING_LINE);
    expect(container.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
    expect(all('.ac-opp')).toHaveLength(0);
    expect(container.querySelector('[class*="spinner"]')).toBeNull();
    expect(container.querySelector('.ac-fine')).toBeNull();
    expect(container.textContent).not.toMatch(/different problem/);
  });

  it('a failed read shows the server\'s message, Try again, and a way to send the words to Ali', async () => {
    await render(null, 'This visit has ended. Reload the card and try again.');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This visit has ended. Reload the card and try again.');
    await click(byText('button', 'Try again'));
    await click(byText('button', 'Send it to Ali instead'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onSendInstead).toHaveBeenCalledTimes(1);
    expect(all('.ac-opp')).toHaveLength(0);
  });
});

describe('reduced motion (everything at once)', () => {
  beforeEach(() => { reduced = true; });

  it('the three tags render as specified: words, rank, range and a tag class for each', async () => {
    await render(RESULT);
    expect(heading()).toBe('I found 3 opportunities');
    expect(texts('.ac-opp b')).toEqual(['Estimates and bids', 'Daily site reports', 'Subcontractor invoices']);
    expect(texts('.ac-rk')).toEqual(['1', '2', '3']);
    expect(texts('.ac-why')).toEqual(['You mentioned this', 'Common in your industry', 'Common in your industry']);
    expect(all('.ac-why').map((e) => e.className)).toEqual(['ac-why ac-why-mentioned', 'ac-why ac-why-common', 'ac-why ac-why-common']);
    expect(texts('.ac-val strong')).toEqual(['$27K to $53K', '$18K to $35K', '$9K to $17K']);
    expect(container.querySelector('.ac-val')?.textContent).toBe('$27K to $53K of staff time a year');
    expect(container.querySelector('.ac-fine')?.textContent).toBe(FINE_LINE);
  });

  it('"I have a different problem" adds the visitor\'s own as the first card, tagged "You added this", and keeps three', async () => {
    await render(RESULT);
    await addOwn('  our invoices go out late every month  ');
    expect(texts('.ac-opp b')).toEqual(['Our invoices go out late every...', 'Estimates and bids', 'Daily site reports']);
    expect(texts('.ac-rk')).toEqual(['1', '2', '3']);
    expect(texts('.ac-why')[0]).toBe('You added this');
    expect(all('.ac-why')[0].className).toBe('ac-why ac-why-own');
    expect(all('.ac-val')[0].textContent).toBe('Open it to set the numbers');
    expect(heading()).toBe('I found 3 opportunities');
    expect(container.querySelector('.ac-otherbox')).toBeNull();
    await click(all('.ac-opp')[0]);
    expect(onPick.mock.calls[0][0]).toMatchObject({ tag: 'own', key: null, range: null, rank: 1 });
  });

  it('a blank different problem adds nothing', async () => {
    await render(RESULT);
    await addOwn('   ');
    expect(texts('.ac-opp b')).toEqual(['Estimates and bids', 'Daily site reports', 'Subcontractor invoices']);
  });

  it('an unknown industry claims no industry: no industry fact, the basis line says "businesses like yours"', async () => {
    await render(GENERAL, null, 'We help people with things.');
    expect(texts('.ac-fact')).toEqual([]);
    expect(container.textContent).not.toMatch(/General business/);
    expect(container.querySelector('.ac-found p')?.textContent).toBe('Based on common workflows in businesses like yours. Add your own below.');
    expect(texts('.ac-opp b')).toHaveLength(3);
  });

  it('the understood words light up; the facts read industry, size, place, then each problem raised', async () => {
    await render(RESULT);
    expect(texts('.ac-heard mark')).toEqual(['35-person', 'Dallas', 'estimates take too long']);
    expect(container.querySelector('.ac-heard')?.textContent).toBe(ANSWER);
    expect(texts('.ac-fact')).toEqual(['Construction', '35-person', 'Dallas', 'Estimates and bids']);
    expect(container.querySelector('.ac-found p')?.textContent).toBe('Based on what you shared and common workflows in construction.');
  });

  it('markup in the visitor\'s words is shown as text, never run', async () => {
    const evil = '<img src=x onerror="window.__pwned=1"> we do estimates';
    await render({ ...RESULT, opportunities: RESULT.opportunities.map((c) => ({ ...c, quote: c.quote ? 'estimates' : null })) }, null, evil);
    expect(container.querySelector('.ac-heard img')).toBeNull();
    expect(container.querySelector('.ac-heard')?.textContent).toBe(evil);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('Back returns to the card; tapping a card hands the pick up', async () => {
    await render(RESULT);
    await click(byText('button', 'Back'));
    await click(all('.ac-opp')[1]);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toMatchObject({ key: 'construction.k2', title: 'Daily site reports' });
  });
});

describe('with motion', () => {
  it('facts appear one at a time, then "I found 3 opportunities", then the cards one at a time', async () => {
    jest.useFakeTimers();
    await render(RESULT);
    expect(texts('.ac-fact')).toEqual([]);
    expect(heading()).toBe('Reading your business');
    await act(async () => { jest.advanceTimersByTime(FACT_MS); });
    expect(texts('.ac-fact')).toEqual(['Construction']);
    await act(async () => { jest.advanceTimersByTime(FACT_MS * 3); });
    expect(texts('.ac-fact')).toHaveLength(4);
    expect(heading()).toBe('I found 3 opportunities');
    expect(all('.ac-opp')).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(PAUSE_MS); });
    expect(all('.ac-opp')).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(CARD_MS * 2); });
    expect(all('.ac-opp')).toHaveLength(3);
    await act(async () => { jest.advanceTimersByTime(10000); });
    expect(all('.ac-opp')).toHaveLength(3);
  });

  it('a problem added before the cards finish appearing shows all three at once, the visitor\'s first', async () => {
    jest.useFakeTimers();
    await render(RESULT);
    await act(async () => { jest.advanceTimersByTime(FACT_MS * 4); });
    expect(all('.ac-opp')).toHaveLength(0);
    await addOwn('late invoices');
    expect(texts('.ac-opp b')).toEqual(['Late invoices', 'Estimates and bids', 'Daily site reports']);
  });

  it('a new answer starts the reveal again and drops an earlier added problem', async () => {
    jest.useFakeTimers();
    await render(RESULT);
    await act(async () => { jest.advanceTimersByTime(10000); });
    await addOwn('late invoices');
    expect(texts('.ac-why')[0]).toBe('You added this');
    await render({ ...GENERAL });
    expect(all('.ac-opp')).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(10000); });
    expect(texts('.ac-why')).not.toContain('You added this');
    expect(texts('.ac-opp b')).toEqual(['Customer emails', 'Scheduling', 'Reporting']);
  });
});
