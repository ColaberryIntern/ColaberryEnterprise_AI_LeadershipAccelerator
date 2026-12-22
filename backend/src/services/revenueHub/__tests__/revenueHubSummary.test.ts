// The real adapters load every service and model; these tests inject their own sources.
jest.mock('../revenueHubSources', () => ({ SOURCES: {} }));

import { buildRevenueHubSummary, type FieldValue, type RevenueHubSummary } from '../revenueHubSummary';
import { FIELDS, FIELD_KEYS, SOURCE_KEYS, visibleFields, type FieldKey, type SourceKey } from '../revenueHubFields';
import type { Source, SourceResult } from '../revenueHubSources';

const NOW = new Date('2026-11-15T18:00:00Z');
const quiet = () => undefined;

const RESULTS: Record<SourceKey, SourceResult> = {
  visitors: { visitors30d: 1200 },
  leads: { leadsTotal: 340 },
  queue: { queuePending: 26 },
  pipeline: { pipelineOpen: 41, pipelineWeighted: 9_450_000 },
  enterprise: { enterpriseInFlight: 6, enterpriseSigned: 2 },
  payments: { cashCollected30d: 1_234_500, cashNet30d: 1_190_000 },
  subscriptions: { mrr: 606_800, activeSubscribers: 57 },
  booked: { bookedAnnualized: 7_281_600 },
};

function fakes(over: Partial<Record<SourceKey, Source>> = {}): { sources: Record<SourceKey, Source>; calls: SourceKey[] } {
  const calls: SourceKey[] = [];
  const sources = {} as Record<SourceKey, Source>;
  for (const k of SOURCE_KEYS) {
    sources[k] = async (ctx) => { calls.push(k); return over[k] ? over[k]!(ctx) : RESULTS[k]; };
  }
  return { sources, calls };
}

const ALL = ['revenue', 'leads', 'lead_queue'];
const run = (sections: string[], extra: Partial<Parameters<typeof buildRevenueHubSummary>[0]> = {}) =>
  buildRevenueHubSummary({ sections, brand: null, now: NOW, log: quiet, sources: fakes().sources, ...extra });
const valueOf = (f: FieldValue | undefined) => (f && 'value' in f ? f.value : undefined);
const withoutPulledAt = (s: RevenueHubSummary) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'pulledAt' ? undefined : v)));

describe('buildRevenueHubSummary: happy path', () => {
  it('returns every field with value, unit, source and pull time for a viewer holding all three sections', async () => {
    const s = await run(ALL);
    expect(Object.keys(s.fields)).toEqual([...FIELD_KEYS]);
    expect(s.fields.cashCollected30d).toEqual({ value: 1_234_500, unit: 'usd_cents', source: FIELDS.cashCollected30d.from, pulledAt: expect.any(String) });
    expect(s.fields.leadsTotal).toMatchObject({ value: 340, unit: 'count' });
    expect(s.window).toEqual({ start: '2026-10-17T05:00:00.000Z', end: '2026-11-16T06:00:00.000Z', days: 30, timezone: 'America/Chicago' });
    expect(s.unscoped).toEqual([]);
    expect(s.brand).toBeNull();
  });

  it('calls each needed source once, even when it fills two fields', async () => {
    const f = fakes();
    await buildRevenueHubSummary({ sections: ALL, brand: null, now: NOW, log: quiet, sources: f.sources });
    expect([...f.calls].sort()).toEqual([...SOURCE_KEYS].sort());
  });
});

describe('section filtering: sections come in from the token; fields outside them are omitted', () => {
  it('a leads-only viewer gets only the lead and pipeline fields, and the other sources are never called', async () => {
    const f = fakes();
    const s = await buildRevenueHubSummary({ sections: ['leads'], brand: null, now: NOW, log: quiet, sources: f.sources });
    expect(Object.keys(s.fields)).toEqual(['leadsTotal', 'pipelineOpen', 'pipelineWeighted']);
    expect([...f.calls].sort()).toEqual(['leads', 'pipeline']);
  });

  it('a lead_queue-only viewer gets only the pending count', async () => {
    expect(Object.keys((await run(['lead_queue'])).fields)).toEqual(['queuePending']);
  });

  it('a revenue viewer without lead_queue gets everything except the queue', async () => {
    expect(Object.keys((await run(['dashboard', 'revenue', 'leads'])).fields)).toEqual(FIELD_KEYS.filter((k) => k !== 'queuePending'));
  });

  it('a viewer with none of the three gets no fields and no source is called', async () => {
    const f = fakes();
    const s = await buildRevenueHubSummary({ sections: ['dashboard', 'students'], brand: null, now: NOW, log: quiet, sources: f.sources });
    expect(s.fields).toEqual({});
    expect(f.calls).toEqual([]);
  });

  it('every field is visible to at least one section, and visibleFields agrees with the table', () => {
    expect(visibleFields(ALL)).toEqual([...FIELD_KEYS]);
    expect(visibleFields([])).toEqual([]);
  });
});

describe('failure: one source down never takes the others with it', () => {
  it.each(SOURCE_KEYS)('source %s throwing marks only its own fields not measured, with the reason', async (key) => {
    const err = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const log = jest.fn();
    const s = await buildRevenueHubSummary({ sections: ALL, brand: null, now: NOW, log, sources: fakes({ [key]: async () => { throw err; } }).sources });
    for (const k of FIELD_KEYS) {
      if (FIELDS[k].source === key) expect(s.fields[k]).toEqual({ notMeasured: 'Source unavailable (UpstreamUnavailable)' });
      else expect(valueOf(s.fields[k])).toBe((RESULTS[FIELDS[k].source] as Record<string, number>)[k]);
    }
    expect(log).toHaveBeenCalledWith('warn', 'revenue_hub_source_failed', expect.objectContaining({ error_class: 'UpstreamUnavailable', context: { source: key } }));
    expect(log).toHaveBeenCalledWith('info', 'revenue_hub_summary', expect.objectContaining({ outcome: 'partial' }));
  });

  it('a source that hangs is cut off at its timeout and reported as TimeoutError', async () => {
    const s = await buildRevenueHubSummary({ sections: ALL, brand: null, now: NOW, log: quiet, timeoutMs: 20,
      sources: fakes({ payments: () => new Promise<SourceResult>(() => undefined) }).sources });
    expect(s.fields.cashNet30d).toEqual({ notMeasured: 'Source unavailable (TimeoutError)' });
    expect(valueOf(s.fields.mrr)).toBe(606_800);
  });

  it('every source down: every field not measured, outcome failure, still no throw', async () => {
    const over = Object.fromEntries(SOURCE_KEYS.map((k) => [k, async () => { throw new Error('boom'); }]));
    const log = jest.fn();
    const s = await buildRevenueHubSummary({ sections: ALL, brand: null, now: NOW, log, sources: fakes(over).sources });
    expect(Object.values(s.fields).every((f) => 'notMeasured' in f!)).toBe(true);
    expect(log).toHaveBeenCalledWith('info', 'revenue_hub_summary', expect.objectContaining({ outcome: 'failure' }));
  });

  it.each([[NaN], [Infinity], [undefined], ['12']])('a source returning %p for a field gives not measured, never a number', async (bad) => {
    const s = await run(ALL, { sources: fakes({ leads: async () => ({ leadsTotal: bad as unknown as number }) }).sources });
    expect(s.fields.leadsTotal).toEqual({ notMeasured: 'Source returned no usable value' });
  });
});

describe('brand', () => {
  it('a brand that owns a source gets its numbers; one that does not gets not measured without calling it', async () => {
    const f = fakes();
    const s = await buildRevenueHubSummary({ sections: ALL, brand: 'colaberry-enterprise', now: NOW, log: quiet, sources: f.sources });
    expect(valueOf(s.fields.enterpriseSigned)).toBe(2);
    expect(s.fields.mrr).toEqual({ notMeasured: 'This number belongs to colaberry-training; no colaberry-enterprise share is recorded' });
    expect(f.calls).not.toContain('subscriptions');
    expect(f.calls).not.toContain('payments');
    expect(f.calls).not.toContain('booked');
  });

  it('lists the fields that could not be scoped (no brand in their data) and still returns them', async () => {
    const s = await run(ALL, { brand: 'colaberry-training' });
    expect(s.unscoped).toEqual(['leadsTotal', 'queuePending', 'pipelineOpen', 'pipelineWeighted']);
    expect(valueOf(s.fields.leadsTotal)).toBe(340);
    expect(valueOf(s.fields.cashCollected30d)).toBe(1_234_500);
    expect(s.fields.enterpriseInFlight).toEqual(expect.objectContaining({ notMeasured: expect.stringContaining('colaberry-enterprise') }));
  });

  it('passes the brand to the source that splits by site, and keeps its not-measured answer', async () => {
    const seen: Array<string | null> = [];
    const s = await run(['revenue'], { brand: 'refactored', sources: fakes({ visitors: async (ctx) => { seen.push(ctx.brand); return { visitors30d: { notMeasured: 'No tracked site belongs to refactored' } }; } }).sources });
    expect(seen).toEqual(['refactored']);
    expect(s.fields.visitors30d).toEqual({ notMeasured: 'No tracked site belongs to refactored' });
  });

  it('the unscoped list only names fields the viewer can see', async () => {
    expect((await run(['lead_queue'], { brand: 'refactored' })).unscoped).toEqual(['queuePending']);
  });
});

describe('idempotency', () => {
  it('the same input twice gives the same body except pulledAt', async () => {
    const a = await run(ALL, { brand: 'colaberry-training' });
    const b = await run(ALL, { brand: 'colaberry-training' });
    expect(withoutPulledAt(b)).toEqual(withoutPulledAt(a));
  });

  it('the same viewer later the same Central day gets the same window', async () => {
    const a = await run(ALL, { now: new Date('2026-11-15T06:00:01Z') });
    const b = await run(ALL, { now: new Date('2026-11-16T05:59:00Z') });
    expect(b.window).toEqual(a.window);
  });
});

// Keep the field table honest: every field names a real source.
it('every field names a source that exists', () => {
  for (const k of FIELD_KEYS as readonly FieldKey[]) expect(SOURCE_KEYS).toContain(FIELDS[k].source);
});
