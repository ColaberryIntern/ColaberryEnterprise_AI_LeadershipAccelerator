import type { RevenueSummary } from '../../revenueSummary';
import { LENS_KEYS, parseTarget, type AttentionItem } from '../todayApi';
import { barHeight, buildBriefing, centralHour, filterByLens, kpiTiles, lensCount, moneyFlow, usd, visibleLenses } from '../todayModel';

const it_ = (over: Partial<AttentionItem>): AttentionItem => ({
  rule: 'stallingDeals', lens: 'pipeline', when: 'today', title: 'T', why: 'W', sources: ['S'], href: '/admin/pipeline', moneyAtStake: null, ...over,
});
const m = (value: number, unit: 'count' | 'usd_cents' = 'count') => ({ value, unit, source: 's', pulledAt: '2026-12-22T15:00:00.000Z' });
const summary = (fields: RevenueSummary['fields']): RevenueSummary => ({ brand: null, window: { start: '', end: '', days: 30, timezone: 'America/Chicago' }, fields, unscoped: [] });
const HREFS = { traffic: '/t', leads: '/l', pipeline: '/p', enterprise: '/e', cash: '/c', cashSubscriptions: '/cs', cashPayments: '/cp' };

describe('buildBriefing (a fixed template, M0 Q7 A)', () => {
  const items = [it_({ title: 'Proposal owed: Acme' }), it_({ title: 'Payment failed' }), it_({ when: 'week', title: 'Leaky page' })];
  it('counts today\'s items and starts with the first', () => {
    const b = buildBriefing(items, 9);
    expect(b.greeting).toBe('Good morning.');
    expect(b.lead).toBe('2 things need you today. Start with this: Proposal owed: Acme.');
    expect(b.start?.title).toBe('Proposal owed: Acme');
    expect(b.note).toBeNull();
  });
  it('one item is singular', () => expect(buildBriefing([items[0]], 9).lead).toBe('1 thing needs you today. Start with this: Proposal owed: Acme.'));
  it('only this week', () => expect(buildBriefing([items[2]], 9).lead).toBe('Nothing needs you today. 1 thing to look at this week, starting with: Leaky page.'));
  it('nothing at all', () => {
    const b = buildBriefing([], 9);
    expect(b.lead).toBe('Nothing needs you today or this week.');
    expect(b.start).toBeNull();
  });
  it('a could-not-check item is never counted as a thing to do, and adds the note', () => {
    const b = buildBriefing([it_({ rule: 'couldNotCheck', lens: null, title: 'Could not check 1 rule' })], 9);
    expect(b.lead).toBe('Nothing needs you today or this week.');
    expect(b.note).toMatch(/may be incomplete/);
  });
  it('greeting boundaries: 11 morning, 12 afternoon, 16 afternoon, 17 evening', () => {
    expect([11, 12, 16, 17].map((h) => buildBriefing([], h).greeting)).toEqual(['Good morning.', 'Good afternoon.', 'Good afternoon.', 'Good evening.']);
  });
  it('the same input twice gives the same briefing', () => expect(buildBriefing(items, 9)).toEqual(buildBriefing(items, 9)));
  it('centralHour reads Central, not UTC', () => {
    expect(centralHour(new Date('2026-12-22T16:00:00Z'))).toBe(10);
    expect(centralHour(new Date('2026-07-01T05:30:00Z'))).toBe(0);
  });
});

describe('lenses', () => {
  const items = [it_({ lens: 'pipeline' }), it_({ lens: 'cash' }), it_({ lens: 'cash' }), it_({ rule: 'couldNotCheck', lens: null })];
  it('each lens count is the length of the queue that lens shows', () => {
    for (const l of [...LENS_KEYS, 'all' as const]) expect(lensCount(items, l)).toBe(filterByLens(items, l).length);
    expect(lensCount(items, 'all')).toBe(4);
    expect(lensCount(items, 'cash')).toBe(2);
    expect(lensCount(items, 'traffic')).toBe(0);
  });
  it('filtering keeps the server order', () => {
    const a = it_({ lens: 'cash', title: 'a' }); const b = it_({ lens: 'cash', title: 'b' });
    expect(filterByLens([b, a], 'cash').map((i) => i.title)).toEqual(['b', 'a']);
  });
  it('which lenses each viewer sees follows the backend rule sections', () => {
    expect(visibleLenses(['revenue']).map((l) => l.id)).toEqual([...LENS_KEYS]);
    expect(visibleLenses(['leads']).map((l) => l.id)).toEqual(['leads', 'pipeline']);
    expect(visibleLenses(['lead_queue']).map((l) => l.id)).toEqual(['leads']);
    expect(visibleLenses([])).toEqual([]);
  });
});

describe('moneyFlow and barHeight', () => {
  it('only the stages the viewer received, in flow order, with the 30-day leak and the kept share', () => {
    const f = moneyFlow(summary({ visitors30d: m(18420), leadsTotal: m(1146), cashCollected30d: m(4_000_000, 'usd_cents'), cashNet30d: m(3_600_000, 'usd_cents'), queuePending: m(1) }), HREFS);
    expect(f.stages.map((s) => [s.key, s.value])).toEqual([['visitors', '18,420'], ['leads', '1,146'], ['collected', '$40,000'], ['net', '$36,000']]);
    expect(f.kept).toBe('90% kept');
    expect(f.leak).toBe('$4,000 refunded in the last 30 days.');
    expect(f.feeder).toBe('1 prospect waits in the Lead Queue before becoming a lead.');
  });
  it('a stage nobody measured says Not measured, never 0, and has no kept or leak line', () => {
    const f = moneyFlow(summary({ cashCollected30d: { notMeasured: 'down' }, cashNet30d: m(0, 'usd_cents') }), HREFS);
    expect(f.stages[0]).toMatchObject({ value: 'Not measured', measured: false, magnitude: null });
    expect(f.kept).toBeNull();
    expect(f.leak).toBeNull();
  });
  it('no collected cash: no kept share (no divide by zero)', () => {
    expect(moneyFlow(summary({ cashCollected30d: m(0, 'usd_cents'), cashNet30d: m(0, 'usd_cents') }), HREFS).kept).toBeNull();
  });
  it('bars: the largest is 170, unmeasured and tiny stages sit at the 34 floor', () => {
    expect(barHeight(18420, 18420)).toBe(170);
    expect(barHeight(null, 18420)).toBe(34);
    expect(barHeight(1, 18420)).toBe(34);
    expect(barHeight(136, 18420)).toBe(85);
  });
});

describe('kpiTiles', () => {
  const full = summary({ mrr: m(606_800, 'usd_cents'), activeSubscribers: m(57), pipelineWeighted: m(9_450_000, 'usd_cents'), pipelineOpen: m(41), enterpriseInFlight: m(6), enterpriseSigned: m(2), cashNet30d: m(1_190_000, 'usd_cents') });
  it('one tile per returned figure, linked to its section', () => {
    expect(kpiTiles(full, [], HREFS).map((t) => [t.key, t.value, t.href])).toEqual([
      ['mrr', '$6,068', '/cs'], ['pipeline', '$94,500', '/p'], ['enterprise', '6', '/e'], ['net', '$11,900', '/cp'], ['failed', '$0', '/c'],
    ]);
  });
  it('a failed payment item shows its money and title; a proposal owed marks the enterprise tile', () => {
    const t = kpiTiles(full, [it_({ rule: 'paymentFailed', title: '2 payments failed in the last 7 days', moneyAtStake: 39800 }), it_({ rule: 'proposalOwed', title: '1 proposal owed' })], HREFS);
    expect(t.find((x) => x.key === 'failed')).toMatchObject({ value: '$398', tone: 'bad' });
    expect(t.find((x) => x.key === 'enterprise')).toMatchObject({ sub: '1 proposal owed', tone: 'warn' });
  });
  it('a check that did not run means not checked, never $0', () => {
    expect(kpiTiles(full, [it_({ rule: 'couldNotCheck', lens: null })], HREFS).find((x) => x.key === 'failed')).toMatchObject({ value: 'Not checked', tone: '' });
  });
  it('no attention list yet: no failed-payments tile at all', () => expect(kpiTiles(full, null, HREFS).map((t) => t.key)).not.toContain('failed'));
  it('a leads-only summary gets only the pipeline tile', () => {
    expect(kpiTiles(summary({ pipelineWeighted: m(100, 'usd_cents'), pipelineOpen: m(1) }), [], HREFS).map((t) => t.key)).toEqual(['pipeline']);
  });
});

describe('parseTarget (the server rule, checked before sending)', () => {
  it('accepts whole dollars and clears on empty', () => {
    expect(parseTarget('60000')).toEqual({ ok: true, dollars: 60000 });
    expect(parseTarget(' $60,000 ')).toEqual({ ok: true, dollars: 60000 });
    expect(parseTarget('0')).toEqual({ ok: true, dollars: 0 });
    expect(parseTarget('100000000')).toEqual({ ok: true, dollars: 100_000_000 });
    expect(parseTarget('')).toEqual({ ok: true, dollars: null });
  });
  it('rejects negative, fractional, words and oversized', () => {
    for (const bad of ['-1', '1.5', 'sixty', '100000001', '1e5']) expect(parseTarget(bad).ok).toBe(false);
  });
  it('usd rounds to dollars and keeps the sign', () => expect([usd(19950), usd(-4000), usd(0)]).toEqual(['$200', '-$40', '$0']));
});
