// The real adapters load every service and model; these tests inject their own sources.
jest.mock('../attentionSources', () => ({ ATTENTION_SOURCES: {} }));

import { buildAttention, orderItems } from '../attentionService';
import { RULE_KEYS, type RuleKey } from '../attentionConfig';
import type { AttentionItem } from '../attentionRules';
import type { AttentionSources, RuleInputs } from '../attentionSources';

const NOW = new Date('2026-12-17T18:00:00Z');
const quiet = () => undefined;
const ALL = ['revenue', 'leads', 'lead_queue'];

/** Every rule fires once with these inputs. */
const FIRING: RuleInputs = {
  proposalOwed: [{ id: 'e1', label: 'Client A', optionsSentAt: new Date('2026-12-14T16:00:00Z'), proposalSentAt: null, signedAt: null, lostAt: null, dealCents: 8_350_000 }],
  paymentFailed: [{ id: 'c1', label: 'Payer A', amountCents: 19900, status: 'declined', collected: false, paymentDate: new Date('2026-12-16T15:00:00Z') }],
  refundStuck: [{ id: 'r1', label: 'Payer C', amountCents: 19900, status: 'pending', createdAt: new Date('2026-12-17T10:00:00Z') }],
  stallingDeals: [{ id: '5', label: 'Acme', stallRisk: 'high', projectedCents: 450_000 }],
  highIntentUntouched: [{ id: '7', label: 'Pat', temperature: 'hot', lastContactAt: null, createdAt: new Date('2026-12-01T00:00:00Z') }],
  waitingForReview: [{ id: 'q1', label: 'Globex', score: 88, expectedCents: null }],
  leakyPage: [{ path: '/ai-workforce-designer', visitors: 3120, booked: 12 }],
  renewalsDue: [{ id: 'm1', label: 'Member', amountCents: 2_189_000, dueDate: '2027-01-02', inDays: 16 }],
  cannotBeMeasured: [{ key: 'gov', label: 'Gov bids', status: 'unmeasurable', drillDownKey: 'gov_bid_pursuit' }],
};

function fakes(over: Partial<Record<RuleKey, (now: Date) => Promise<unknown>>> = {}) {
  const calls: RuleKey[] = [];
  const sources = Object.fromEntries(RULE_KEYS.map((k) => [k, async (now: Date) => {
    calls.push(k);
    return over[k] ? over[k]!(now) : FIRING[k];
  }])) as unknown as AttentionSources;
  return { sources, calls };
}
const run = (sections: string[], over: Parameters<typeof fakes>[0] = {}, extra: object = {}) =>
  buildAttention({ sections, now: NOW, log: quiet, sources: fakes(over).sources, ...extra });

describe('buildAttention: one queue, ordered', () => {
  it('today before this week, then money at stake (largest first, unknown last), then the spec order', async () => {
    const { items } = await run(ALL);
    expect(items.map((i) => [i.rule, i.when, i.moneyAtStake])).toEqual([
      ['proposalOwed', 'today', 8_350_000],
      ['stallingDeals', 'today', 450_000],
      ['paymentFailed', 'today', 19900],
      ['refundStuck', 'today', 19900],
      ['renewalsDue', 'week', 2_189_000],
      ['highIntentUntouched', 'week', null],
      ['waitingForReview', 'week', null],
      ['leakyPage', 'week', null],
      ['cannotBeMeasured', 'week', null],
    ]);
  });

  it('every item names its sources and a screen inside the admin', async () => {
    for (const i of (await run(ALL)).items) {
      expect(i.sources.length).toBeGreaterThan(0);
      expect(i.href.startsWith('/admin/')).toBe(true);
    }
  });

  it('an empty day gives an empty queue', async () => {
    const none = Object.fromEntries(RULE_KEYS.map((k) => [k, async () => []]));
    expect((await run(ALL, none)).items).toEqual([]);
  });
});

describe('idempotency', () => {
  it('the same day and input twice gives the same list in the same order', async () => {
    const a = await run(ALL);
    const b = await run(ALL, {}, { now: new Date('2026-12-17T23:59:00Z') }); // later the same Central day
    expect(b).toEqual(a);
  });

  it('input order does not change the output', async () => {
    const two = [FIRING.paymentFailed[0], { ...FIRING.paymentFailed[0], id: 'c2', label: 'Payer B' }];
    const a = await run(ALL, { paymentFailed: async () => two });
    const b = await run(ALL, { paymentFailed: async () => [...two].reverse() });
    expect(b).toEqual(a);
  });
});

describe('section filtering', () => {
  it('a leads-only viewer gets only the lead and pipeline rules, and no other source is read', async () => {
    const f = fakes();
    const { items } = await buildAttention({ sections: ['leads'], now: NOW, log: quiet, sources: f.sources });
    expect(items.map((i) => i.rule).sort()).toEqual(['highIntentUntouched', 'stallingDeals']);
    expect([...f.calls].sort()).toEqual(['highIntentUntouched', 'stallingDeals']);
  });

  it('a lead_queue-only viewer gets only the review queue', async () => {
    expect((await run(['lead_queue'])).items.map((i) => i.rule)).toEqual(['waitingForReview']);
  });

  it('no Revenue section: nothing runs, nothing returns', async () => {
    const f = fakes();
    expect((await buildAttention({ sections: ['students'], now: NOW, log: quiet, sources: f.sources })).items).toEqual([]);
    expect(f.calls).toEqual([]);
  });
});

describe('a failed source', () => {
  it.each(RULE_KEYS)('%s down: only its rule drops, and one "could not check" item names it', async (rule) => {
    const log = jest.fn();
    const err = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    const { items } = await buildAttention({ sections: ALL, now: NOW, log, sources: fakes({ [rule]: async () => { throw err; } }).sources });
    const rules = items.map((i) => i.rule);
    expect(rules).not.toContain(rule);
    expect(rules.filter((r) => r === 'couldNotCheck')).toHaveLength(1);
    expect(rules).toHaveLength(RULE_KEYS.length); // eight rules + one could-not-check
    const cnc = items.find((i) => i.rule === 'couldNotCheck') as AttentionItem;
    expect(cnc).toMatchObject({ when: 'today', lens: null, moneyAtStake: null, href: '/admin/revenue' });
    expect(cnc.why).toContain('(UpstreamUnavailable)');
    expect(log).toHaveBeenCalledWith('warn', 'revenue_hub_attention_source_failed', expect.objectContaining({ error_class: 'UpstreamUnavailable', context: { rule } }));
  });

  it('two sources down: still ONE could-not-check item, naming both', async () => {
    const { items } = await run(ALL, { leakyPage: async () => { throw new Error('x'); }, renewalsDue: async () => { throw new Error('y'); } });
    const cnc = items.filter((i) => i.rule === 'couldNotCheck');
    expect(cnc).toHaveLength(1);
    expect(cnc[0].title).toBe('Could not check 2 rules');
    expect(cnc[0].why).toMatch(/Leaky page .*Renewals due/);
  });

  it('a hanging source is cut off at its timeout', async () => {
    const { items } = await run(ALL, { cannotBeMeasured: () => new Promise(() => undefined) }, { timeoutMs: 20 });
    expect(items.find((i) => i.rule === 'couldNotCheck')!.why).toContain('(TimeoutError)');
  });

  it('a failure the viewer cannot see is never mentioned to them', async () => {
    const { items } = await run(['lead_queue'], { renewalsDue: async () => { throw new Error('x'); } });
    expect(items.map((i) => i.rule)).toEqual(['waitingForReview']);
  });
});

describe('orderItems', () => {
  it('puts could-not-check after the rules at the same when and money', () => {
    const base: Omit<AttentionItem, 'rule' | 'when'> = { lens: null, title: 't', why: 'w', sources: [], href: '/admin/x', moneyAtStake: null };
    const ordered = orderItems([
      { ...base, rule: 'couldNotCheck', when: 'today' },
      { ...base, rule: 'refundStuck', when: 'today' },
      { ...base, rule: 'leakyPage', when: 'week' },
    ]);
    expect(ordered.map((i) => i.rule)).toEqual(['refundStuck', 'couldNotCheck', 'leakyPage']);
  });
});
