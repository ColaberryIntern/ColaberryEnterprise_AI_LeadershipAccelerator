const mockQuery = jest.fn();
const mockTransaction = jest.fn();
jest.mock('../../config/database', () => ({
  sequelize: {
    query: (...args: unknown[]) => mockQuery(...args),
    transaction: (cb: (t: unknown) => Promise<unknown>) => mockTransaction(cb),
  },
}));
const mockList = jest.fn();
const mockGet = jest.fn();
jest.mock('../paysimpleService', () => ({
  listRecentPayments: (...a: unknown[]) => mockList(...a),
  getPayment: (...a: unknown[]) => mockGet(...a),
}));

import { syncPaysimpleCharges } from '../paysimpleChargeLedgerService';

const links = [
  { kind: 'payment', id: '101', enrollment_id: 'enr-a', subscription_id: 'sub-a', source: 'subscription' },
  { kind: 'payment', id: '102', enrollment_id: 'enr-b', subscription_id: null, source: 'deposit_credit' },
  { kind: 'schedule', id: '900', enrollment_id: 'enr-a', subscription_id: 'sub-a', source: 'schedule' },
  { kind: 'payment', id: 'not-a-number', enrollment_id: 'enr-c', subscription_id: null, source: 'enrollment' },
];
const ps = (Id: number, o: Record<string, unknown> = {}) => ({
  Id, Amount: 199, Status: 'Settled', PaymentDate: '2026-11-01T00:00:00Z', RecurringScheduleId: 0, ...o,
});
const upserts = () => mockQuery.mock.calls.filter((c) => String(c[0]).includes('INSERT INTO paysimple_charges'));

describe('syncPaysimpleCharges', () => {
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    jest.resetAllMocks();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockTransaction.mockImplementation((cb: (t: unknown) => Promise<unknown>) => cb({ tx: true }));
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes('UNION ALL')) return Promise.resolve(links);
      if (sql.includes('LEAST(')) return Promise.resolve([{ since: '2026-07-10T00:00:00Z' }]);
      return Promise.resolve([]);
    });
  });
  afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); });

  it('upserts linked payments and our schedule charges, inside one transaction', async () => {
    mockList.mockResolvedValue([ps(101), ps(102, { Amount: 50 }), ps(103, { RecurringScheduleId: 900 }), ps(104, { RecurringScheduleId: 555 })]);
    const s = await syncPaysimpleCharges();
    expect(s).toMatchObject({ rows: 3, collectedRows: 3, missing: [] });
    expect(upserts().map((c) => c[1].replacements.id).sort()).toEqual(['101', '102', '103']);
    expect(upserts().every((c) => c[1].transaction)).toBe(true);
  });

  it('never sends a non-numeric id to PaySimple', async () => {
    mockList.mockResolvedValue([]);
    mockGet.mockResolvedValue(ps(1));
    await syncPaysimpleCharges();
    expect(mockGet.mock.calls.map((c) => c[0])).not.toContain('not-a-number');
  });

  it('reads an older linked payment directly, and reports one it cannot read', async () => {
    mockList.mockResolvedValue([ps(101)]);
    const failure = Object.assign(new Error('boom'), { error_class: 'UpstreamUnavailable' });
    mockGet.mockRejectedValue(failure);
    const s = await syncPaysimpleCharges();
    expect(mockGet).toHaveBeenCalledWith('102');
    expect(s.missing).toEqual(['102']);
    expect(JSON.parse(warnSpy.mock.calls[0][0])).toMatchObject({ event: 'payment_read_failed', error_class: 'UpstreamUnavailable' });
  });

  it('writes nothing when the PaySimple list fails', async () => {
    mockList.mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    await expect(syncPaysimpleCharges()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(upserts()).toHaveLength(0);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('refuses a list that hit the page cap, so a partial sync never looks complete', async () => {
    mockList.mockResolvedValue(Array.from({ length: 200 * 60 }, (_, i) => ps(10_000 + i)));
    await expect(syncPaysimpleCharges()).rejects.toMatchObject({ name: 'ContractViolation' });
    expect(upserts()).toHaveLength(0);
  });

  it('the upsert keeps a manual link when the sync refreshes its status', async () => {
    mockList.mockResolvedValue([ps(101)]);
    await syncPaysimpleCharges();
    const sql = String(upserts()[0][0]);
    expect(sql).toContain('ON CONFLICT (paysimple_payment_id) DO UPDATE');
    expect(sql).toMatch(/link_source = CASE WHEN paysimple_charges\.link_source = 'manual' THEN 'manual'/);
  });

  it('is idempotent: a second run upserts the same rows with the same values', async () => {
    mockList.mockResolvedValue([ps(101), ps(102, { Amount: 50 })]);
    mockGet.mockResolvedValue(ps(1));
    await syncPaysimpleCharges();
    const first = upserts().map((c) => c[1].replacements);
    mockQuery.mockClear();
    await syncPaysimpleCharges();
    expect(upserts().map((c) => c[1].replacements)).toEqual(first);
  });
});

describe('syncPaysimpleCharges during a PaySimple block (2026-12-03)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const guard = require('../paysimpleBlockGuard');
  afterEach(() => guard.resetPaysimpleBlockGuard());

  it('fails without calling PaySimple or writing while the block cooldown is open', async () => {
    jest.resetAllMocks();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    guard.recordPaysimpleResponse(403, 'Sorry, you have been blocked | Cloudflare');
    await expect(syncPaysimpleCharges()).rejects.toMatchObject({ name: 'UpstreamUnavailable' });
    expect(mockList).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
