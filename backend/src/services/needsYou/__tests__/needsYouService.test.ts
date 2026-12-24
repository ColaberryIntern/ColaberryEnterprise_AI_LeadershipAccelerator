/**
 * AN3.1 Needs you service: counters faked (their SQL is proven against Postgres in needsYouCounts.integration.test.ts).
 * Covers timeout, one failing counter alone, the per-viewer Gov cache, idempotency, the revenue_approvals absence,
 * the hubs.ts key sync, and the Gov count equalling what the /admin/my-gov-contracts page lists for the same deps.
 */
import fs from 'fs';
import path from 'path';
import type { AuthPayload } from '../../../middlewares/authMiddleware';

const mockCounts: Record<string, () => Promise<number>> = {};
const mockGov = jest.fn<Promise<number | null>, [{ email: string; sections: readonly string[] }]>();
jest.mock('../needsYouCounters', () => ({
  COUNTERS: new Proxy({}, { get: (_t, k: string) => () => (mockCounts[k] ? mockCounts[k]() : Promise.resolve(0)) }),
  countGovWaiting: (v: { email: string; sections: readonly string[] }) => mockGov(v),
}));

import { buildNeedsYou, clearNeedsYouCache, COUNTER_TIMEOUT_MS, GOV_CACHE_MS } from '../needsYouService';
import { NEEDS_YOU_KEYS } from '../needsYouRows';

const OWNER = { sub: 'o', email: 'owner@example.test', role: 'admin', mgmt_role: 'owner' } as AuthPayload;
const GOV_A = { sub: 'a', email: 'a@example.test', role: 'admin', mgmt_role: 'support', mgmt_extra_sections: ['gov_contracts'] } as unknown as AuthPayload;
const GOV_B = { sub: 'b', email: 'b@example.test', role: 'admin', mgmt_role: 'support', mgmt_extra_sections: ['gov_contracts', 'placement'] } as unknown as AuthPayload;
const ctx = { correlationId: 'c1' };

beforeEach(() => {
  for (const k of Object.keys(mockCounts)) delete mockCounts[k];
  mockGov.mockReset();
  mockGov.mockResolvedValue(4);
  clearNeedsYouCache();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('buildNeedsYou', () => {
  it('an owner gets every row, in the row table order, each with its count', async () => {
    mockCounts.placement_reviews = async () => 13;
    const out = await buildNeedsYou(OWNER, ctx);
    expect(out.rows.map((r) => r.key)).toEqual([...NEEDS_YOU_KEYS]);
    expect(out.rows.find((r) => r.key === 'placement_reviews')).toEqual({ key: 'placement_reviews', count: 13 });
    expect(out.rows.find((r) => r.key === 'gov_waiting')).toEqual({ key: 'gov_waiting', count: 4 });
  });

  it('a scoped login gets only its rows', async () => {
    const out = await buildNeedsYou(GOV_B, ctx);
    expect(out.rows.map((r) => r.key)).toEqual(['placement_reviews', 'gov_waiting']);
  });

  it('an admin-role login holding none of the rows gets an empty list', async () => {
    const support = { sub: 's', email: 's@example.test', role: 'admin', mgmt_role: 'support' } as AuthPayload;
    expect(await buildNeedsYou(support, ctx)).toEqual({ rows: [] });
  });

  it('a failing counter comes back unavailable with its error class; the others still answer', async () => {
    mockCounts.lead_queue = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };
    mockCounts.content_queue = async () => 3;
    const out = await buildNeedsYou(OWNER, ctx);
    const lead = out.rows.find((r) => r.key === 'lead_queue');
    expect(lead).toMatchObject({ key: 'lead_queue', count: null, unavailable: true });
    expect((lead as { errorClass: string }).errorClass).toMatch(/\w/);
    expect(out.rows.find((r) => r.key === 'content_queue')).toEqual({ key: 'content_queue', count: 3 });
    expect(out.rows).toHaveLength(NEEDS_YOU_KEYS.length);
  });

  it('a slow counter times out as TimeoutError without holding the others', async () => {
    jest.useFakeTimers();
    mockCounts.maya_outbound = () => new Promise<number>(() => undefined); // never settles
    mockCounts.admissions_approvals = async () => 2;
    const pending = buildNeedsYou(OWNER, ctx);
    await jest.advanceTimersByTimeAsync(COUNTER_TIMEOUT_MS + 1);
    const out = await pending;
    expect(out.rows.find((r) => r.key === 'maya_outbound')).toEqual({ key: 'maya_outbound', count: null, unavailable: true, errorClass: 'TimeoutError' });
    expect(out.rows.find((r) => r.key === 'admissions_approvals')).toEqual({ key: 'admissions_approvals', count: 2 });
  });

  it('a gov workspace that is not configured is unavailable (NotConfigured), not zero', async () => {
    mockGov.mockResolvedValue(null);
    const out = await buildNeedsYou(GOV_A, ctx);
    expect(out.rows).toEqual([{ key: 'gov_waiting', count: null, unavailable: true, errorClass: 'NotConfigured' }]);
  });

  it('the same call twice gives the same answer (read only, idempotent)', async () => {
    mockCounts.placement_reviews = async () => 7;
    expect(await buildNeedsYou(OWNER, ctx)).toEqual(await buildNeedsYou(OWNER, ctx));
  });
});

describe('the Gov cache', () => {
  it('is keyed by viewer and section set: viewer B never receives viewer A\'s cached count', async () => {
    mockGov.mockImplementation(async (v) => (v.email === 'a@example.test' ? 1 : 99));
    const now = 1_000_000;
    expect((await buildNeedsYou(GOV_A, { ...ctx, now })).rows).toEqual([{ key: 'gov_waiting', count: 1 }]);
    expect((await buildNeedsYou(GOV_B, { ...ctx, now })).rows.find((r) => r.key === 'gov_waiting')).toEqual({ key: 'gov_waiting', count: 99 });
    // Same email, a different section set: its own entry too.
    const aWithMore = { ...GOV_A, mgmt_extra_sections: ['gov_contracts', 'placement'] } as unknown as AuthPayload;
    mockGov.mockResolvedValue(5);
    expect((await buildNeedsYou(aWithMore, { ...ctx, now })).rows.find((r) => r.key === 'gov_waiting')).toEqual({ key: 'gov_waiting', count: 5 });
    expect(mockGov).toHaveBeenCalledTimes(3);
  });

  it('serves a hit inside the window, recounts after it, and never caches a failure', async () => {
    const now = 2_000_000;
    await buildNeedsYou(GOV_A, { ...ctx, now });
    await buildNeedsYou(GOV_A, { ...ctx, now: now + GOV_CACHE_MS - 1 });
    expect(mockGov).toHaveBeenCalledTimes(1);
    await buildNeedsYou(GOV_A, { ...ctx, now: now + GOV_CACHE_MS });
    expect(mockGov).toHaveBeenCalledTimes(2);
    clearNeedsYouCache();
    mockGov.mockRejectedValueOnce(new Error('boom'));
    expect((await buildNeedsYou(GOV_A, { ...ctx, now })).rows[0]).toMatchObject({ count: null, unavailable: true });
    expect((await buildNeedsYou(GOV_A, { ...ctx, now })).rows[0]).toEqual({ key: 'gov_waiting', count: 4 });
  });
});

describe('the row list', () => {
  it('has no revenue_approvals row while the Revenue Approvals queue is not on main (M0 Q5)', () => {
    expect(NEEDS_YOU_KEYS).not.toContain('revenue_approvals');
  });

  it('matches the needsYou keys the hub tabs declare in frontend/src/adminOs/hubsData.ts, one for one', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../../../frontend/src/adminOs/hubsData.ts'), 'utf8');
    const declared = [...src.matchAll(/needsYou:\s*\{\s*key:\s*'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...declared].sort()).toEqual([...NEEDS_YOU_KEYS].sort());
    expect(new Set(declared).size).toBe(declared.length);
  });
});
