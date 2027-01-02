import {
  BATCH_MAX, cardVisitsForLead, dedupeTaps, EVENTS_BODY, recordTaps, SESSION_TAP_CAP, summarizeTaps, summarizeVisitForLead,
  TAP_NAMES, tapLabel, type EventDeps, type SummaryDeps, type Tap,
} from '../connectEvents';
import { memorySessionStore } from './memorySessionStore';
import { memoryTapStore } from './memoryTapStore';

/**
 * SC8.2: the tap schema (names allowlist, key-only targets, batch bounds), dedupe, the 2,000-a-visit cap logged once,
 * replay idempotency, the lead-page grouping and the one-per-visit Activity summary. The Postgres store (ON CONFLICT,
 * the lead join) is covered by connectEvents.integration.test.ts in CI's integration tier.
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const lines = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

const taps = (from: number, n: number, name: Tap['name'] = 'tile_open'): Tap[] => Array.from({ length: n }, (_, i) => ({ seq: from + i, name }));

async function world() {
  const sessions = memorySessionStore();
  const s = await sessions.insert({ field_lead_source_id: 'fs-1', correlation_id: 'c-1' });
  const store = memoryTapStore();
  const deps: EventDeps = { sessions: { sessions, sources: { store: {} as never, now: () => new Date(), code: () => '' } }, store };
  return { sid: s.id, store, deps };
}

describe('EVENTS_BODY', () => {
  it('accepts allowlisted names with key-like targets', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'opportunity_open', target: 'construction.change_order_capture' }, { seq: 2, name: 'story_open', target: 'turning-call-intent' }] }).success).toBe(true);
  });
  it('refuses a name outside the allowlist, an extra field, and text in the target (an answer, a name, an email)', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'keypress' }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'tile_open', answer: 'We run a shop' }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'answer_sent', target: 'We run a 40-person construction company' }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'exchange_sent', target: 'Dana Reyes' }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'exchange_sent', target: 'dana@example.com' }] }).success).toBe(false);
  });
  it('bounds: 0 taps and 51 taps refused, 50 accepted; target at 120 accepted, 121 refused; seq must be a positive integer', () => {
    expect(EVENTS_BODY.safeParse({ taps: [] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: taps(1, BATCH_MAX + 1) }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: taps(1, BATCH_MAX) }).success).toBe(true);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'tile_open', target: 'a'.repeat(120) }] }).success).toBe(true);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'tile_open', target: 'a'.repeat(121) }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 0, name: 'tile_open' }] }).success).toBe(false);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1.5, name: 'tile_open' }] }).success).toBe(false);
  });
  it('the allowlist has no typed-text names', () => {
    expect(TAP_NAMES.filter((n) => /text|type|input|key/.test(n))).toEqual([]);
  });

  it('SC8.4: signup_sent is accepted (no target) and labelled for the lead page', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'signup_sent' }] }).success).toBe(true);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'signup_sent', target: 'dana@example.com' }] }).success).toBe(false);
    expect(tapLabel('signup_sent')).toBe('Created an account (sign-in email sent)');
  });

  it('qr_share_open (Share my QR code) is accepted and labelled for the lead page', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'qr_share_open' }] }).success).toBe(true);
    expect(tapLabel('qr_share_open')).toBe('Opened the QR code to share the card');
  });

  it('website_open (the logo opens the company website) is accepted without a target and labelled', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'website_open' }] }).success).toBe(true);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'website_opened' }] }).success).toBe(false);
    expect(tapLabel('website_open')).toBe('Opened the company website from the logo');
  });

  it('pack_option_open (SP2.1, a Solution Pack opened from the card) takes the pack slug as its target and is labelled', () => {
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'pack_option_open', target: 'insurance-agencies' }] }).success).toBe(true);
    expect(EVENTS_BODY.safeParse({ taps: [{ seq: 1, name: 'pack_option_open', target: 'not a slug' }] }).success).toBe(false);
    expect(tapLabel('pack_option_open')).toBe('Opened a Solution Pack demo');
  });
});

describe('dedupeTaps', () => {
  it('keeps the first tap for each seq', () => {
    expect(dedupeTaps([{ seq: 1, name: 'tile_open' }, { seq: 2, name: 'back' }, { seq: 1, name: 'story_open' }])).toEqual([{ seq: 1, name: 'tile_open' }, { seq: 2, name: 'back' }]);
  });
});

describe('recordTaps', () => {
  it('an unknown or malformed visit is no_session and stores nothing', async () => {
    const { store, deps } = await world();
    expect(await recordTaps('5e550000-0000-4000-8000-000000000999', { taps: taps(1, 2) }, 'c', deps)).toEqual({ status: 'no_session' });
    expect(await recordTaps('not-a-uuid', { taps: taps(1, 2) }, 'c', deps)).toEqual({ status: 'no_session' });
    expect(store.rows).toHaveLength(0);
  });

  it('stores a batch in order, and a replayed batch adds nothing', async () => {
    const { sid, store, deps } = await world();
    expect(await recordTaps(sid, { taps: taps(1, 3) }, 'c', deps)).toEqual({ status: 'ok', accepted: 3, dropped: 0 });
    expect(await recordTaps(sid, { taps: taps(1, 3) }, 'c', deps)).toEqual({ status: 'ok', accepted: 0, dropped: 0 });
    expect(store.rows.map((r) => r.seq)).toEqual([1, 2, 3]);
  });

  it('a duplicate seq inside one batch stores once', async () => {
    const { sid, store, deps } = await world();
    await recordTaps(sid, { taps: [{ seq: 1, name: 'tile_open' }, { seq: 1, name: 'back' }] }, 'c', deps);
    expect(store.rows.map((r) => r.name)).toEqual(['tile_open']);
  });

  it('the batch that crosses 2,000 keeps what fits, drops the rest and logs once; later batches drop silently', async () => {
    const { sid, store, deps } = await world();
    for (let i = 0; i < 39; i += 1) await recordTaps(sid, { taps: taps(1 + i * 50, 50) }, 'c', deps); // 1,950
    expect(store.rows).toHaveLength(1950);
    expect(await recordTaps(sid, { taps: taps(1951, 49) }, 'c', deps)).toEqual({ status: 'ok', accepted: 49, dropped: 0 }); // 1,999
    expect(await recordTaps(sid, { taps: taps(2000, 3) }, 'c', deps)).toEqual({ status: 'ok', accepted: 1, dropped: 2 }); // tap 2,000 kept; 2,001+ dropped
    expect(await recordTaps(sid, { taps: taps(2003, 5) }, 'c', deps)).toEqual({ status: 'ok', accepted: 0, dropped: 5 });
    expect(store.rows).toHaveLength(SESSION_TAP_CAP);
    const capped = lines().filter((l) => l.event === 'synapse_connect_events_capped');
    expect(capped).toHaveLength(1);
    expect(capped[0]).toMatchObject({ level: 'warn', outcome: 'partial', context: { session_id: sid, cap: 2000, dropped: 2 } });
  });
});

describe('cardVisitsForLead', () => {
  it('groups the lead\'s taps by visit, in order, with labels and confirmed false', async () => {
    const store = memoryTapStore({ 'v-1': 7, 'v-2': 7, 'v-3': 8 });
    await store.insert('v-1', [{ seq: 1, name: 'tile_open', target: 'ai_training' }, { seq: 2, name: 'answer_sent' }], 'c');
    await store.insert('v-2', [{ seq: 1, name: 'story_open', target: 'call-intent' }], 'c');
    await store.insert('v-3', [{ seq: 1, name: 'back' }], 'c');
    const visits = await cardVisitsForLead(7, store);
    expect(visits.map((v) => v.session_id)).toEqual(['v-2', 'v-1']);
    expect(visits[1].taps.map((t) => [t.name, t.target, t.label])).toEqual([
      ['tile_open', 'ai_training', 'Opened a "How can I help" tile'], ['answer_sent', null, 'Asked about their business'],
    ]);
    expect(visits.every((v) => v.confirmed === false)).toBe(true);
  });
  it('a lead with no card visits has none', async () => {
    expect(await cardVisitsForLead(99, memoryTapStore())).toEqual([]);
  });
  it('SC8.3: a visit the person signed in and claimed is confirmed; the others stay unconfirmed', async () => {
    const store = memoryTapStore({ 'v-1': 7, 'v-2': 7 }, new Set(['v-1']));
    await store.insert('v-1', [{ seq: 1, name: 'back' }], 'c');
    await store.insert('v-2', [{ seq: 1, name: 'back' }], 'c');
    const visits = await cardVisitsForLead(7, store);
    expect(Object.fromEntries(visits.map((v) => [v.session_id, v.confirmed]))).toEqual({ 'v-1': true, 'v-2': false });
  });
});

describe('summarizeTaps and summarizeVisitForLead', () => {
  const row = (seq: number, name: string, target: string | null = null) => ({ seq, name, target, created_at: new Date(0) });

  it('the summary lists the taps in order, caps at 30 lines and counts by name', () => {
    const s = summarizeTaps([row(1, 'tile_open', 'ai_training'), row(2, 'opportunity_open', 'construction.faster_estimates')]);
    expect(s.subject).toBe('Synapse Connect: explored the card (2 taps)');
    expect(s.body).toBe('Opened a "How can I help" tile (ai_training)\nOpened an opportunity (construction.faster_estimates)');
    expect(s.counts).toEqual({ tile_open: 1, opportunity_open: 1 });
    const many = summarizeTaps(Array.from({ length: 33 }, (_, i) => row(i + 1, 'back')));
    expect(many.body.split('\n')).toHaveLength(31);
    expect(many.body.endsWith('and 3 more')).toBe(true);
    expect(summarizeTaps([row(1, 'back')]).subject).toBe('Synapse Connect: explored the card (1 tap)');
  });

  function summaryDeps(over: Partial<SummaryDeps> = {}): SummaryDeps & { log: jest.Mock } {
    const written: Array<{ lead_id: number; metadata: Record<string, unknown> }> = [];
    return {
      leadOf: async () => 7,
      store: { listForSession: async () => [row(1, 'tile_open', 'ai_training'), row(2, 'answer_sent')] },
      exists: async (leadId, sessionId) => written.some((w) => w.lead_id === leadId && w.metadata.session_id === sessionId),
      log: jest.fn(async (p) => { written.push(p); }),
      ...over,
    } as SummaryDeps & { log: jest.Mock };
  }

  it('writes one Activity row for the linked lead; a second call adds nothing', async () => {
    const d = summaryDeps();
    await summarizeVisitForLead('v-1', 'c-9', d);
    await summarizeVisitForLead('v-1', 'c-9', d);
    expect(d.log).toHaveBeenCalledTimes(1);
    expect(d.log.mock.calls[0][0]).toMatchObject({
      lead_id: 7, type: 'system', subject: 'Synapse Connect: explored the card (2 taps)',
      metadata: { subtype: 'synapse_connect_taps', session_id: 'v-1', taps: 2, confirmed: false, correlation_id: 'c-9' },
    });
  });

  it('no lead on the visit, or no taps: nothing is written', async () => {
    const a = summaryDeps({ leadOf: async () => null });
    await summarizeVisitForLead('v-1', 'c', a);
    const b = summaryDeps({ store: { listForSession: async () => [] } });
    await summarizeVisitForLead('v-1', 'c', b);
    expect(a.log).not.toHaveBeenCalled();
    expect(b.log).not.toHaveBeenCalled();
  });

  it('a failure is logged with its class and never thrown (the lead is already saved)', async () => {
    const d = summaryDeps({ log: jest.fn(async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); }) as never });
    await expect(summarizeVisitForLead('v-1', 'c-2', d)).resolves.toBeUndefined();
    expect(lines().find((l) => l.event === 'synapse_connect_taps_summary_failed')).toMatchObject({ level: 'error', error_class: 'SequelizeConnectionError', correlation_id: 'c-2' });
  });
});
