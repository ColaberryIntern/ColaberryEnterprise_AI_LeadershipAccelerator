import { BOX_FIELDS, boxIsReturned, boxText } from '../flowBoxes';
import type { RevenueSummary, SummaryField } from '../revenueSummary';
import { FLOW_BOXES } from '../screens';

const m = (value: number, unit: 'count' | 'usd_cents' = 'count'): SummaryField => ({ value, unit, source: 's', pulledAt: '2026-12-22T15:00:00.000Z' });
const nm = (why: string): SummaryField => ({ notMeasured: why });
const sum = (fields: RevenueSummary['fields']): RevenueSummary => ({ brand: null, window: { start: '', end: '', days: 30, timezone: 'America/Chicago' }, fields, unscoped: [] });

describe('boxText: what each box says', () => {
  const full = sum({
    visitors30d: m(23510), leadsTotal: m(1307), queuePending: m(312), pipelineOpen: m(913), pipelineWeighted: m(17330049, 'usd_cents'),
    enterpriseInFlight: m(10), enterpriseSigned: m(2), cashCollected30d: m(5236000, 'usd_cents'), cashNet30d: m(5116400, 'usd_cents'),
    bookedAnnualized: m(9200000, 'usd_cents'),
  });

  it.each([
    ['visitors', '23,510', 'last 30 days'],
    ['leads', '1,307', '+312 to review'],
    ['openPipeline', '913', '$173,300 weighted'],
    ['enterprise', '10 in flight', '2 signed'],
    ['collected', '$52,360', 'net $51,164, 30 days'],
    ['bookedPerYear', '$92,000', 'annualized'],
  ] as const)('%s: %s / %s', (key, value, sub) => {
    expect(boxText(key, full)).toEqual({ value, sub, hint: undefined });
  });

  it('cents round to whole dollars', () => {
    expect(boxText('bookedPerYear', sum({ bookedAnnualized: m(149, 'usd_cents') })).value).toBe('$1');
  });

  it('a not-measured field says Not measured with its reason as the hint, never 0', () => {
    const t = boxText('collected', sum({ cashCollected30d: nm('Source unavailable (TimeoutError)'), cashNet30d: nm('Source unavailable (TimeoutError)') }));
    expect(t.value).toBe('Not measured');
    expect(t.sub).toBe('net not measured');
    expect(t.hint).toContain('TimeoutError');
  });

  it('a measured zero is shown as 0 (only a measured zero)', () => {
    expect(boxText('visitors', sum({ visitors30d: m(0) })).value).toBe('0');
  });

  it('leads: without the queue field the sub says all leads; a queue-only viewer sees the queue as the number', () => {
    expect(boxText('leads', sum({ leadsTotal: m(5) })).sub).toBe('all leads');
    expect(boxText('leads', sum({ queuePending: m(312) }))).toEqual({ value: '312', sub: 'to review', hint: undefined });
    expect(boxText('leads', sum({ leadsTotal: m(5), queuePending: nm('down') })).sub).toBe('review queue not measured');
  });

  it('enterprise: one half missing is named, not zeroed', () => {
    expect(boxText('enterprise', sum({ enterpriseInFlight: nm('x'), enterpriseSigned: m(2) }))).toMatchObject({ value: 'Not measured', sub: '2 signed' });
  });
});

describe('boxIsReturned', () => {
  it('a box is returned when the viewer received any of its fields', () => {
    expect(boxIsReturned('leads', sum({ queuePending: m(1) }))).toBe(true);
    expect(boxIsReturned('collected', sum({ leadsTotal: m(1) }))).toBe(false);
    expect(boxIsReturned('collected', sum({ cashNet30d: nm('x') }))).toBe(true);
  });

  it('every flow box has fields, and no field feeds two boxes', () => {
    const all = FLOW_BOXES.flatMap((b) => BOX_FIELDS[b.key]);
    expect(FLOW_BOXES.every((b) => BOX_FIELDS[b.key].length > 0)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });
});
