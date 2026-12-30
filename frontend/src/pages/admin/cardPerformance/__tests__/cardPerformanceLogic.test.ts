import { changeText, money, moneyExact, pct, roiText, RULES, shortDate, toneOf } from '../cardPerformanceFormat';
import { dualAxisLayout, lineMaxFor, niceBarScale } from '../dualAxis';
import { SAMPLE_VIEW } from '../cardPerformanceSample';

describe('conditional formatting rules', () => {
  it('pins the approved thresholds', () => {
    expect(RULES).toEqual({ lead_rate: { good: 15, watch: 5 }, lead_to_customer: { good: 20, watch: 10 }, roi: { good: 3, watch: 1 } });
  });

  it.each([
    ['lead_rate', 15, 'g'], ['lead_rate', 14.9, 'a'], ['lead_rate', 5, 'a'], ['lead_rate', 4.9, 'r'], ['lead_rate', 0, 'r'],
    ['lead_to_customer', 20, 'g'], ['lead_to_customer', 19.9, 'a'], ['lead_to_customer', 10, 'a'], ['lead_to_customer', 9.9, 'r'],
    ['roi', 3, 'g'], ['roi', 2.9, 'a'], ['roi', 1, 'a'], ['roi', 0.9, 'r'], ['roi', -1, 'r'],
  ] as const)('%s at %p is %s (boundaries are inclusive on the upper band)', (metric, value, tone) => {
    expect(toneOf(metric, value)).toBe(tone);
  });

  it('missing data is neutral, never red', () => {
    expect(toneOf('lead_rate', null)).toBe('n');
    expect(toneOf('roi', undefined)).toBe('n');
    expect(toneOf('lead_to_customer', Number.NaN)).toBe('n');
  });
});

describe('formatting', () => {
  it('money keeps null as null so the caller picks honest words', () => {
    expect(money(null)).toBeNull();
    expect(money(3850000)).toBe('$38,500');
    expect(money(0)).toBe('$0');
    expect(moneyExact(16.9)).toBe('$16.90');
  });

  it('percent and ROI say n/a or the reason instead of a computed zero', () => {
    expect(pct(null)).toBe('n/a');
    expect(pct(19.4)).toBe('19%');
    expect(roiText(16.9, 'ok')).toBe('16.9x');
    expect(roiText(null, 'add_cost')).toBe('Add cost');
    expect(roiText(null, 'no_cost')).toBe('no cost');
    expect(roiText(null, 'no_revenue')).toBe('No revenue data yet');
  });

  it('change vs the previous window, including a zero previous window', () => {
    expect(changeText({ previous: 10, change_pct: 38, direction: 'up' }, 'vs prior 30 days')).toEqual({ dir: 'up', text: '38% vs prior 30 days' });
    expect(changeText({ previous: 10, change_pct: -12, direction: 'down' }, 'vs prior')).toEqual({ dir: 'down', text: '12% vs prior' });
    expect(changeText({ previous: 0, change_pct: null, direction: 'up' }, 'vs prior')).toEqual({ dir: 'up', text: 'new vs prior' });
    expect(changeText({ previous: 0, change_pct: 0, direction: 'flat' }, 'vs prior')).toEqual({ dir: 'flat', text: 'no change vs prior' });
    expect(changeText({ previous: null, change_pct: null, direction: 'none' }, 'vs prior')).toEqual({ dir: 'none', text: 'no earlier data' });
    expect(changeText(undefined, 'vs prior').dir).toBe('none');
  });

  it('short dates do not shift with the timezone', () => {
    expect(shortDate('2026-12-09')).toBe('Dec 9');
    expect(shortDate(null)).toBe('');
  });
});

describe('dual-axis scale', () => {
  it('picks 4 nice steps that cover the tallest bar, as the preview does', () => {
    expect(niceBarScale(44)).toEqual({ step: 15, max: 60 });
    expect(niceBarScale(10)).toEqual({ step: 5, max: 20 });
    expect(niceBarScale(4)).toEqual({ step: 1, max: 4 });
    expect(niceBarScale(0)).toEqual({ step: 1, max: 4 });
    expect(niceBarScale(2000)).toEqual({ step: 500, max: 2000 });
    expect(niceBarScale(3000)).toEqual({ step: 1000, max: 4000 });
  });

  it('keeps the right axis at 40% unless a value is higher', () => {
    expect(lineMaxFor([17, 25, 0])).toBe(40);
    expect(lineMaxFor([null, null])).toBe(40);
    expect(lineMaxFor([50])).toBe(63);
  });

  it('lays out the approved daily chart: ticks on both sides, one bar per day', () => {
    const g = dualAxisLayout({ ...SAMPLE_VIEW.daily });
    expect(g.leftTicks.map((t) => t.text)).toEqual(['60', '45', '30', '15', '0']);
    expect(g.rightTicks.map((t) => t.text)).toEqual(['40%', '30%', '20%', '10%', '0%']);
    expect(g.bars).toHaveLength(14);
    expect(g.bars[0]).toMatchObject({ x: 42.1, width: 28.7, height: 13.8, y: 134.2 });
    expect(g.labels.map((l) => l.text)).toEqual(SAMPLE_VIEW.daily.labels);
    expect(g.segments).toHaveLength(1);
    expect(g.points).toHaveLength(14);
  });

  it('breaks the line where a value is missing and thins labels on long windows', () => {
    const g = dualAxisLayout({ labels: ['1', '2', '3', '4'], bars: [1, 0, 2, 3], line: [10, null, 20, 30], lineMax: 40 });
    expect(g.segments.map((s) => s.length)).toEqual([1, 2]);
    const long = dualAxisLayout({ labels: Array.from({ length: 90 }, (_, i) => String(i)), bars: Array(90).fill(1), line: Array(90).fill(null), lineMax: 40 });
    expect(long.labels.length).toBeLessThanOrEqual(15);
    expect(long.points).toHaveLength(0);
  });
});
