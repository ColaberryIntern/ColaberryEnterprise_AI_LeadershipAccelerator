import { computeMetrics, median, formatMinutes, briefingLine, NOT_ENOUGH, type MetricsOpportunity, type MetricsEvent } from '../marketplaceMetrics';
import { marketplaceBriefingLine } from '../marketplaceMetricsIo';

/** MK3.3 (CC-20261206-ab28): the first measured SYNAPSE numbers. All values are obviously fake. */
const T0 = Date.parse('2026-12-01T15:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60000);
const opp = (id: string, status: string, budgetMax: number | null = null): MetricsOpportunity => ({ id, createdAt: at(0), status, budgetMax });
const ev = (id: string, toStatus: string, min: number): MetricsEvent => ({ opportunityId: id, toStatus, at: at(min) });

describe('median', () => {
  it('odd, even, one, none', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeNull();
    expect(median([NaN, 2])).toBe(2);
  });
});

describe('computeMetrics on a fixture set', () => {
  const opps = [opp('a', 'submitted'), opp('b', 'won', 1111), opp('c', 'lost'), opp('d', 'delivered', 3333), opp('e', 'scored')];
  const events = [
    ev('a', 'scored', 2), ev('a', 'opened', 12), ev('a', 'draft_ready', 20), ev('a', 'submitted', 50),
    ev('b', 'scored', 4), ev('b', 'opened', 24), ev('b', 'draft_ready', 34), ev('b', 'submitted', 94), ev('b', 'won', 2000),
    ev('c', 'scored', 6), ev('c', 'opened', 36), ev('c', 'lost', 100), // never drafted: skipped in the later stages
    ev('d', 'scored', 1), ev('d', 'opened', 5), ev('d', 'draft_ready', 9), ev('d', 'submitted', 13), ev('d', 'won', 60),
    ev('d', 'building', 120), ev('d', 'delivered', 120 + 30 * 60),
    ev('e', 'scored', 3),
    ev('a', 'scored', 999), // a later repeat never replaces the first time
  ];
  const m = computeMetrics(opps, events);

  it('stage medians (odd and even counts)', () => {
    const by = Object.fromEntries(m.stages.map((s) => [s.key, s]));
    expect(by.pull_scored).toMatchObject({ medianMinutes: 3, n: 5 });      // 1,2,3,4,6
    expect(by.scored_opened).toMatchObject({ medianMinutes: 15, n: 4 });   // 4,10,20,30 -> (10+20)/2
    expect(by.opened_draft).toMatchObject({ medianMinutes: 8, n: 3 });     // 4,8,10
    expect(by.draft_submitted).toMatchObject({ medianMinutes: 30, n: 3 }); // 4,30,60
  });
  it('win rate counts only decided ones (won, building, delivered vs lost); open ones never count', () => {
    expect(m.winRate).toEqual({ value: 66.7, won: 2, lost: 1 });
    expect(m.submitted).toBe(3);
    expect(m.counts).toEqual({ submitted: 1, won: 1, lost: 1, delivered: 1, scored: 1 });
  });
  it('average won value (internal) and build hours', () => {
    expect(m.avgWonValue).toBe(2222);
    expect(m.builds).toEqual({ medianHours: 30, n: 1, items: [{ id: 'd', hours: 30 }] });
  });
  it('idempotent: same data, same numbers, in any order', () => {
    expect(computeMetrics(opps, events)).toEqual(m);
    expect(computeMetrics([...opps].reverse(), [...events].reverse())).toEqual(m);
  });
});

describe('failure and boundary', () => {
  it('missing or backwards timestamps are skipped, never NaN', () => {
    const m = computeMetrics([opp('a', 'opened'), { ...opp('b', 'scored'), createdAt: new Date('nope') }],
      [ev('a', 'opened', 10), ev('a', 'scored', 20), { opportunityId: 'b', toStatus: 'scored', at: new Date('nope') }]);
    expect(m.stages.find((s) => s.key === 'scored_opened')).toMatchObject({ medianMinutes: null, n: 0 }); // opened before scored: skew
    expect(m.stages.find((s) => s.key === 'pull_scored')).toMatchObject({ medianMinutes: 20, n: 1 });
    expect(JSON.stringify(m)).not.toMatch(/NaN|null,"n":[1-9]/);
  });
  it('one opportunity: its own numbers; none: every value null, shown as "not enough data yet"', () => {
    const one = computeMetrics([opp('a', 'scored')], [ev('a', 'scored', 7)]);
    expect(one.stages[0]).toMatchObject({ medianMinutes: 7, n: 1 });
    const none = computeMetrics([], []);
    expect(none.stages.every((s) => s.medianMinutes === null && s.n === 0)).toBe(true);
    expect(none.winRate).toEqual({ value: null, won: 0, lost: 0 });
    expect(none.avgWonValue).toBeNull(); expect(none.builds.medianHours).toBeNull();
    const line = briefingLine(none);
    expect(line).toContain(NOT_ENOUGH);
    expect(line).not.toMatch(/\b0 min|NaN|undefined/);
  });
  it('open opportunities alone give no win rate', () => {
    expect(computeMetrics([opp('a', 'submitted'), opp('b', 'interview')], []).winRate.value).toBeNull();
  });
});

describe('reading it', () => {
  it('formats minutes, hours and days', () => {
    expect(formatMinutes(42)).toBe('42 min'); expect(formatMinutes(210)).toBe('3.5 h'); expect(formatMinutes(3024)).toBe('2.1 days');
    expect(formatMinutes(null)).toBe(NOT_ENOUGH);
  });
  it('the briefing line carries no money', () => {
    const line = briefingLine(computeMetrics([opp('d', 'won', 3333)], [ev('d', 'scored', 1)]));
    expect(line).not.toMatch(/3333|3,333|\$/);
    expect(line).toMatch(/^SYNAPSE marketplace, median times: pull to scored 1 min/);
  });
});

describe('the weekly briefing line', () => {
  const load = jest.fn(async () => computeMetrics([], []));
  beforeEach(() => load.mockClear());
  it('appears in the weekly briefing only (once a week); the daily one never asks', async () => {
    expect(await marketplaceBriefingLine('daily', load)).toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(await marketplaceBriefingLine('weekly', load)).toMatch(/^SYNAPSE marketplace/);
  });
  it('a failing read is logged and left out; the briefing goes on', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await marketplaceBriefingLine('weekly', async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); })).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"error_class":"SequelizeConnectionError"'));
    warn.mockRestore();
  });
});
