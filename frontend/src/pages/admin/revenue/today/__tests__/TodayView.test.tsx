import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { SummaryState } from '../../revenueSummary';
import type { SectionKey } from '../../screens';
import type { AttentionItem, CashToday } from '../todayApi';
import { TodayView } from '../TodayPage';

/** RV2.4: Today rendered with fakes for every state. Only the api module is faked. */
const mockGet = jest.fn();
const mockPut = jest.fn();
jest.mock('../../../../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a), put: (...a: unknown[]) => mockPut(...a) } }));

const m = (value: number, unit: 'count' | 'usd_cents' = 'count') => ({ value, unit, source: 's', pulledAt: '2026-12-22T15:00:00.000Z' });
const FIELDS = {
  visitors30d: m(18420), leadsTotal: m(1146), queuePending: m(312), pipelineOpen: m(41), pipelineWeighted: m(9_450_000, 'usd_cents'),
  enterpriseInFlight: m(6), enterpriseSigned: m(2), cashCollected30d: m(4_128_000, 'usd_cents'), cashNet30d: m(4_008_600, 'usd_cents'),
  mrr: m(606_800, 'usd_cents'), activeSubscribers: m(57), bookedAnnualized: m(9_200_000, 'usd_cents'),
};
const READY: SummaryState = { status: 'ready', data: { brand: null, window: { start: '', end: '', days: 30, timezone: 'America/Chicago' }, fields: FIELDS, unscoped: [] } };
const item = (over: Partial<AttentionItem>): AttentionItem => ({ rule: 'stallingDeals', lens: 'pipeline', when: 'today', title: 'T', why: 'W', sources: ['S'], href: '/admin/opportunities?tab=at_risk', moneyAtStake: null, ...over });
const ITEMS: AttentionItem[] = [
  item({ rule: 'proposalOwed', lens: 'enterprise', title: 'Proposal owed: Northwind', moneyAtStake: 7_200_000, href: '/admin/enterprise-clients' }),
  item({ rule: 'paymentFailed', lens: 'cash', title: '2 payments failed in the last 7 days', moneyAtStake: 39_800, href: '/admin/revenue/cash' }),
  item({ rule: 'renewalsDue', lens: 'cash', when: 'week', title: '3 renewals in the next 45 days', moneyAtStake: 597_000, href: '/admin/revenue/cash' }),
  item({ rule: 'leakyPage', lens: 'traffic', when: 'week', title: '1 page leaking visitors', href: '/admin/funnel' }),
];
const weeks = Array.from({ length: 12 }, (_, i) => ({ start: `2026-10-${String(5 + i).padStart(2, '0')}T05:00:00.000Z`, end: '', label: `W${i}`, membershipsCents: 100_000 * i, depositsCents: 10_000, refundsCents: i === 3 ? 20_000 : 0 }));
const cash = (over: Partial<CashToday> = {}): CashToday => ({
  timezone: 'America/Chicago', source: 'Revenue payments', weeks, mayEdit: true, targetUnavailable: false,
  month: { label: 'December', start: '2026-12-01T06:00:00.000Z', end: '2027-01-01T06:00:00.000Z', daysLeft: 10, collectedCents: 4_500_000, netCents: 4_400_000 },
  targetDollars: 60_000, progress: { state: 'short', targetCents: 6_000_000, netCents: 4_400_000, gapCents: 1_600_000, perDayCents: 160_000 }, ...over,
});

let bodies: Record<string, () => Promise<unknown>>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  bodies = { attention: async () => ({ items: ITEMS }), 'cash-today': async () => cash() };
  mockGet.mockReset();
  mockGet.mockImplementation((path: string) => bodies[path.split('/').pop()!]().then((data) => ({ data })));
  mockPut.mockReset();
  mockPut.mockResolvedValue({ data: {} });
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function render(held: SectionKey[] = ['revenue', 'leads', 'lead_queue'], summary: SummaryState = READY) {
  await act(async () => { root.render(<MemoryRouter><TodayView summary={summary} held={held} apiEnabled /></MemoryRouter>); });
  await flush();
}
const q = (s: string) => host.querySelector(s);
const t = (s: string) => q(`[data-testid="${s}"]`)?.textContent ?? null;
const all = (s: string) => [...host.querySelectorAll(s)].map((e) => e.textContent!.trim());
const click = async (s: string) => { await act(async () => { (q(s) as HTMLElement).click(); }); await flush(); };
const failWith = (status?: number) => async () => { throw Object.assign(new Error('x'), { response: status ? { status } : undefined }); };

describe('every number on Today traces to the summary, the attention list or the cash summary', () => {
  it('each shown figure is one of the fakes, formatted, or derived from them in a stated way', async () => {
    await render();
    const usd = (c: number) => `$${Math.round(c / 100).toLocaleString('en-US')}`;
    const n = (v: number) => v.toLocaleString('en-US');
    const allowed = new Set<string>([
      ...Object.values(FIELDS).map((f) => (f.unit === 'usd_cents' ? usd(f.value) : n(f.value))),
      '6 in flight', '$0', usd(39_800), usd(7_200_000), usd(597_000),
      usd(4_400_000), usd(6_000_000), usd(160_000), // month net, target, per day (cash-today)
      ...['4', '2', '1', '0'], // lens counts: the queue filtered by lens
    ]);
    const shown = [
      ...all('.rev-flow-v'), ...all('.rev-tile-v'), t('rev-target-net')!, ...all('[data-testid="rev-target-state"] b'),
      ...all('.rev-lens-n'), ...all('.rev-q-money').map((s) => s.replace(' at stake', '')),
    ].filter((s) => s !== '' && s !== 'Target met');
    expect(shown.length).toBeGreaterThan(15);
    for (const s of shown) expect([s, allowed.has(s.replace('/day', ''))]).toEqual([s, true]);
    expect(t('rev-target-of')).toBe(`of ${usd(6_000_000)}`);
  });
});

describe('target card', () => {
  it('no target set: says Set a target, offers it to an editor', async () => {
    bodies['cash-today'] = async () => cash({ targetDollars: null, progress: { state: 'unset' } });
    await render();
    expect(t('rev-target-state')).toBe('Set a target');
    expect(t('rev-target-change')).toBe('Set a target');
  });
  it('no target and not an editor: says who sets it, no button', async () => {
    bodies['cash-today'] = async () => cash({ targetDollars: null, progress: { state: 'unset' }, mayEdit: false });
    await render();
    expect(t('rev-target-state')).toBe('Set a target. An owner or admin sets it.');
    expect(q('[data-testid="rev-target-change"]')).toBeNull();
  });
  it('set and short: the per-day figure and the gap', async () => {
    await render();
    expect(t('rev-target-state')).toBe('$1,600/day needed to close the $16,000 gap');
    expect(q('.rev-target-bar')!.getAttribute('aria-label')).toBe('73% of target');
  });
  it('met', async () => {
    bodies['cash-today'] = async () => cash({ progress: { state: 'met', targetCents: 100, netCents: 4_400_000 } });
    await render();
    expect(t('rev-target-state')).toBe('Target met');
    expect(q('.rev-target-bar')!.getAttribute('aria-label')).toBe('100% of target');
  });
  it('the target setting unreadable: says so, offers no edit', async () => {
    bodies['cash-today'] = async () => cash({ targetDollars: null, targetUnavailable: true, progress: { state: 'unset' } });
    await render();
    expect(t('rev-target-state')).toMatch(/Target unavailable/);
    expect(q('[data-testid="rev-target-change"]')).toBeNull();
  });
  it('an invalid entry is refused before sending; a valid one is saved and the card reloads', async () => {
    await render();
    await click('[data-testid="rev-target-change"]');
    const input = q('[data-testid="rev-target-input"]') as HTMLInputElement;
    const type = async (v: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const submit = async () => { await act(async () => { q('[data-testid="rev-target-form"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await flush(); };
    for (const bad of ['-5', '1.5', 'lots', '100000001']) {
      await type(bad);
      await submit();
      expect(t('rev-target-error')).toBeTruthy();
    }
    expect(mockPut).not.toHaveBeenCalled();
    const before = mockGet.mock.calls.filter((c) => c[0].endsWith('/cash-today')).length;
    await type('75,000');
    await submit();
    expect(mockPut).toHaveBeenCalledWith('/api/admin/revenue-hub/target', { dollars: 75000 }, expect.anything());
    expect(mockGet.mock.calls.filter((c) => c[0].endsWith('/cash-today')).length).toBe(before + 1);
    expect(q('[data-testid="rev-target-form"]')).toBeNull();
  });
  it('a refused save says to reload and keeps the form', async () => {
    mockPut.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 403 } }));
    await render();
    await click('[data-testid="rev-target-change"]');
    await act(async () => { q('[data-testid="rev-target-form"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(t('rev-target-error')).toMatch(/Reload to see the current value/);
  });
});

describe('lenses and the queue', () => {
  it('each lens count equals the queue it shows, and the queue keeps the server order', async () => {
    await render();
    expect(all('.rev-q-title')).toEqual(ITEMS.map((i) => i.title));
    for (const lens of ['all', 'traffic', 'leads', 'pipeline', 'enterprise', 'cash', 'refunds', 'room']) {
      // eslint-disable-next-line no-await-in-loop
      await click(`[data-testid="rev-lens-${lens}"]`);
      const shown = q('[data-testid="rev-queue"]') ? host.querySelectorAll('[data-testid="rev-queue-item"]').length : 0;
      expect([lens, Number(t(`rev-lens-count-${lens}`))]).toEqual([lens, shown]);
      expect(q(`[data-testid="rev-lens-${lens}"]`)!.getAttribute('aria-pressed')).toBe('true');
    }
  });
  it('an empty queue says Nothing here, and the briefing says nothing needs you', async () => {
    bodies.attention = async () => ({ items: [] });
    await render();
    expect(t('rev-queue-empty')).toBe('Nothing here.');
    expect(t('rev-briefing-lead')).toMatch(/Nothing needs you today or this week\./);
  });
  it('the briefing starts with the first today item and links to it', async () => {
    await render();
    expect(t('rev-briefing-lead')).toMatch(/2 things need you today\. Start with this: Proposal owed: Northwind\./);
    expect(q('[data-testid="rev-briefing-start"]')!.getAttribute('href')).toBe('/admin/enterprise-clients');
  });
});

describe('failures and access', () => {
  it('attention down: queue and briefing say unavailable; tiles keep the summary numbers, no failed-payments tile', async () => {
    bodies.attention = failWith(500);
    await render();
    expect(t('rev-queue-status')).toMatch(/Unavailable/);
    expect(t('rev-briefing')).toMatch(/unavailable/);
    expect(q('[data-testid="rev-tile-mrr"]')).not.toBeNull();
    expect(q('[data-testid="rev-tile-failed"]')).toBeNull();
  });
  it('cash summary down: target and chart say unavailable, never $0', async () => {
    bodies['cash-today'] = failWith(500);
    await render();
    expect(t('rev-target-status')).toMatch(/Unavailable/);
    expect(t('rev-chart-status')).toMatch(/Unavailable/);
    expect(q('[data-testid="rev-target-net"]')).toBeNull();
  });
  it('the summary down: no money flow or tiles, a plain message', async () => {
    await render(undefined, { status: 'error' });
    expect(q('[data-testid="rev-money-flow"]')).toBeNull();
    expect(q('[data-testid="rev-tiles"]')).toBeNull();
    expect(t('rev-summary-unavailable')).toMatch(/did not load/);
  });
  it('leads only: no cash request, no target or chart, only the Leads and Pipeline lenses', async () => {
    await render(['leads']);
    expect(mockGet.mock.calls.map((c) => c[0])).toEqual(['/api/admin/revenue-hub/attention']);
    expect(q('[data-testid="rev-target"]')).toBeNull();
    expect(q('[data-testid="rev-chart"]')).toBeNull();
    expect(all('.rev-lens b').map((s) => s.replace(/\d+$/, ''))).toEqual(['Everything', 'Leads', 'Pipeline']);
  });
});

describe('the 12-week chart and the old-tab map', () => {
  it('twelve weeks, each with its exact figures in its title', async () => {
    await render();
    const wk = host.querySelectorAll('[data-testid="rev-chart-week"]');
    expect(wk).toHaveLength(12);
    expect(wk[3].querySelector('title')!.textContent).toBe('Week of W3: memberships $3,000, deposits $100, refunds $200');
    expect(wk[3].querySelector('.rev-bar-r')).not.toBeNull();
    expect(wk[0].querySelector('.rev-bar-m')).toBeNull(); // zero memberships draws no bar
  });
  it('no cash in twelve weeks says so', async () => {
    bodies['cash-today'] = async () => cash({ weeks: weeks.map((w) => ({ ...w, membershipsCents: 0, depositsCents: 0, refundsCents: 0 })) });
    await render();
    expect(t('rev-chart-empty')).toMatch(/No cash/);
  });
  it('the old-tab map lists all nine old addresses under the sections that hold them', async () => {
    await render();
    expect(host.querySelectorAll('[data-testid="rev-moved-list"] code')).toHaveLength(9);
    expect(all('[data-testid="rev-fold-cash"] code')).toEqual(['/admin/revenue', '/admin/refunds']);
  });
});
