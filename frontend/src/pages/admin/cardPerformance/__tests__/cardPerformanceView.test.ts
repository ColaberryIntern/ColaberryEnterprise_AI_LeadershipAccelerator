import { toCardView } from '../cardPerformanceView';
import { SAMPLE_VIEW } from '../cardPerformanceSample';
import { emptyReport, liveReport } from '../__fixtures__/cardPerformanceReport';

describe('toCardView (live data)', () => {
  it('builds KPI tiles with sub-KPIs, tones and change vs the previous window', () => {
    const v = toCardView(liveReport());
    expect(v.mode).toBe('real');
    const tile = (k: string) => v.kpis.find((t) => t.key === k)!;
    expect(tile('visits')).toMatchObject({ value: '20', change: { dir: 'up', text: '100% vs prior 30 days' } });
    expect(tile('visits').subs).toEqual(['18 unique devices', '2 repeat visits', '5 from LinkedIn']);
    expect(tile('leads')).toMatchObject({ value: '4', tone: 'g' });
    expect(tile('customers')).toMatchObject({ value: '1', tone: 'g' });
    expect(tile('roi')).toMatchObject({ value: '7.0x', tone: 'g', change: { dir: 'up', text: 'up from 2.5x' } });
    expect(tile('roi').subs[0]).toBe('$4,000 revenue / $500 cost');
    expect(tile('engaged').value).toBe('60%');
    for (const t of v.kpis) expect(t.subs.length).toBeGreaterThanOrEqual(1);
  });

  it('formats source and event cells by the rules, and words for missing data', () => {
    const v = toCardView(liveReport());
    expect(v.sources[0]).toMatchObject({ id: 's1', leadRate: { text: '20%', tone: 'g' }, toCustomer: { text: '33%', tone: 'g' }, roi: { text: '7.0x', tone: 'g' } });
    expect(v.sources[1]).toMatchObject({ revenue: 'No revenue data yet', roi: { text: 'Add cost', tone: 'n' }, leadRate: { text: '0%', tone: 'r' } });
    expect(v.total).toMatchObject({ name: 'Total', id: null, leadRate: { text: '15%', tone: 'g' } });
    expect(v.events[0]).toMatchObject({ kind: 'Run', when: 'Dec 18 · Plano', cost: '$50', roi: { text: 'No revenue data yet', tone: 'n' }, toCustomer: { tone: 'r' } });
    expect(v.ideas[0]).toEqual({ label: 'Change order capture', muted: 'Construction', value: 4 });
    expect(v.daily).toEqual({ labels: ['29', '30'], bars: [0, 20], line: [null, 20], lineMax: 40 });
  });

  it('an empty report says so in words, with no fabricated numbers', () => {
    const v = toCardView(emptyReport());
    expect(v.takeaway).toBe('No outside visits in the last 30 days. 51 build and test visits were left out.');
    expect(v.kpis.find((t) => t.key === 'revenue')).toMatchObject({ value: 'n/a', subs: ['No revenue data yet'] });
    expect(v.kpis.find((t) => t.key === 'roi')).toMatchObject({ value: 'n/a', tone: 'n', subs: ['Add a cost per source below'] });
    expect(v.total).toBeNull();
    expect(v.people).toEqual([]);
  });
});

describe('SAMPLE_VIEW (the approved preview)', () => {
  it('carries the approved numbers and tones', () => {
    expect(SAMPLE_VIEW.kpis.map((k) => [k.label, k.value, k.tone])).toEqual([
      ['Visits', '214', 'n'], ['Engaged', '61%', 'a'], ['Leads', '41', 'g'], ['Customers', '10', 'g'], ['Revenue', '$38,500', 'n'], ['ROI', '16.9x', 'g'],
    ]);
    expect(SAMPLE_VIEW.sources.map((s) => [s.name, s.leadRate.text, s.leadRate.tone, s.roi.text])).toEqual([
      ['Printed card', '15%', 'g', '44.7x'], ['Email signature', '11%', 'a', 'no cost'], ['LinkedIn', '12%', 'a', 'no cost'], ['Events (Boston, Dallas)', 'n/a', 'n', '5.7x'],
    ]);
    expect(SAMPLE_VIEW.events.map((e) => [e.kind, e.toCustomer.text, e.roi.text, e.roi.tone])).toEqual([
      ['Event', '20%', '5.7x', 'g'], ['Run', '25%', 'no cost', 'n'], ['Event', '20%', '5.7x', 'g'], ['Run', '0%', 'no cost', 'n'], ['Run', '0%', '-1.0x', 'r'],
    ]);
    expect(SAMPLE_VIEW.eventChart).toEqual({ labels: ['Boston', 'Plano', 'Dallas', 'Frisco', 'Richardson'], bars: [10, 8, 5, 3, 2], line: [20, 25, 20, 0, 0], lineMax: 40 });
  });
});
