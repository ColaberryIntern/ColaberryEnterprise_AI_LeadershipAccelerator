const mockStore = new Map<string, unknown>();
jest.mock('../../../settingsService', () => ({
  getSetting: async (k: string) => (mockStore.has(k) ? mockStore.get(k) : null),
  setSetting: async (k: string, v: unknown) => { mockStore.set(k, v); },
}));

import type { RevenueTransaction } from '../../../revenuePaymentsService';
import { buildCashToday, type CashTodaySources } from '../cashTodayService';
import { TARGET_SETTING_KEY, TargetInput, readTarget, saveTarget } from '../targetStore';

const NOW = new Date('2026-12-22T16:00:00Z');
const tx = (date: string, amount: number, over: Partial<RevenueTransaction> = {}): RevenueTransaction => ({
  id: date + amount, date, payer_name: 'P', payer_email: 'p@example.test', type: 'membership', plan: null, amount,
  status: 'settled', paysimple_payment_id: null, refundable: false, counted: true, enrollment_id: null, lead_id: null, ...over,
});
const ROWS = [
  tx('2026-12-01T06:00:00Z', 1000), // first instant of December, Central
  tx('2026-12-01T05:59:59Z', 7000), // still November in Central
  tx('2026-12-15T12:00:00Z', -200, { type: 'refund', status: 'succeeded', counted: false }),
];
const src = (over: Partial<CashTodaySources> = {}): CashTodaySources => ({ payments: async () => ROWS, target: async () => 75_000, ...over });

beforeEach(() => mockStore.clear());

describe('buildCashToday', () => {
  it('the Central month, net by the RV2.1 rule, the target and twelve weeks', async () => {
    const b = await buildCashToday({ now: NOW, sources: src() });
    expect(b.month).toMatchObject({ label: 'December', daysLeft: 10, collectedCents: 100_000, netCents: 80_000 });
    expect(b.targetDollars).toBe(75_000);
    expect(b.progress).toMatchObject({ state: 'short', gapCents: 7_420_000, perDayCents: 742_000 });
    expect(b.weeks).toHaveLength(12);
    expect(b.targetUnavailable).toBe(false);
  });
  it('no target set: progress is unset (the card says Set a target)', async () => {
    expect((await buildCashToday({ now: NOW, sources: src({ target: async () => null }) })).progress).toEqual({ state: 'unset' });
  });
  it('target met', async () => {
    expect((await buildCashToday({ now: NOW, sources: src({ target: async () => 800 }) })).progress.state).toBe('met');
  });
  it('payments down: the whole call fails (never a made-up zero)', async () => {
    await expect(buildCashToday({ now: NOW, sources: src({ payments: async () => { throw new Error('ECONNREFUSED'); } }) })).rejects.toThrow('ECONNREFUSED');
  });
  it('payments hanging: cut off as TimeoutError', async () => {
    await expect(buildCashToday({ now: NOW, timeoutMs: 20, sources: src({ payments: () => new Promise(() => undefined) }) })).rejects.toMatchObject({ name: 'TimeoutError' });
  });
  it('only the target down: cash still returns, the target is marked unavailable and logged', async () => {
    const log = jest.fn();
    const b = await buildCashToday({ now: NOW, log, sources: src({ target: async () => { throw new Error('db'); } }) });
    expect(b).toMatchObject({ targetDollars: null, targetUnavailable: true, month: { netCents: 80_000 } });
    expect(log).toHaveBeenCalledWith('revenue_hub_target_read_failed', expect.objectContaining({ error_class: expect.any(String) }));
  });
  it('the same day twice gives the same body', async () => {
    const later = new Date('2026-12-23T05:00:00Z'); // 11 pm Central, still Dec 22
    expect(await buildCashToday({ now: later, sources: src() })).toEqual(await buildCashToday({ now: NOW, sources: src() }));
  });
});

describe('targetStore', () => {
  it('empty until set; set, read back, set again the same, clear', async () => {
    expect(await readTarget()).toBeNull();
    await saveTarget(75_000);
    expect(mockStore.get(TARGET_SETTING_KEY)).toEqual({ dollars: 75_000 });
    await saveTarget(75_000);
    expect(await readTarget()).toBe(75_000);
    await saveTarget(null);
    expect(mockStore.get(TARGET_SETTING_KEY)).toEqual({ dollars: null });
    expect(await readTarget()).toBeNull();
  });
  it('a stored value that no longer parses reads as not set, and is logged', async () => {
    mockStore.set(TARGET_SETTING_KEY, { dollars: 'lots' });
    const log = jest.fn();
    expect(await readTarget(log)).toBeNull();
    expect(log).toHaveBeenCalledWith('revenue_hub_target_unreadable', expect.objectContaining({ error_class: 'ContractViolation' }));
  });
  it('TargetInput: whole dollars 0 to 100,000,000 or null; nothing else', () => {
    for (const ok of [0, 1, 75_000, 100_000_000, null]) expect(TargetInput.safeParse({ dollars: ok }).success).toBe(true);
    for (const bad of [-1, 0.5, 100_000_001, '75000', Infinity, NaN, true, undefined]) expect(TargetInput.safeParse({ dollars: bad }).success).toBe(false);
    expect(TargetInput.safeParse({ dollars: 1, extra: 1 }).success).toBe(false);
    expect(TargetInput.safeParse({}).success).toBe(false);
  });
});
