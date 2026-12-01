const mockQuery = jest.fn();
jest.mock('../../config/database', () => ({
  sequelize: { query: (...args: unknown[]) => mockQuery(...args) },
}));

import { DIGEST_CASH_SQL, LEDGER_MAX_AGE_HOURS, getDigestCash, getDigestCashOrNull } from '../digestCashService';

const NOW = Date.parse('2026-12-02T07:00:00Z');
const row = { net_cents: 2570800, paying_today: 21, mrr_cents: 382900, ledger_rows: 129, synced_at: '2026-12-02T06:15:00Z' };

describe('digestCashService', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    mockQuery.mockReset();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('sums the PaySimple charge ledger, not subscription dates', () => {
    expect(DIGEST_CASH_SQL).toContain('FROM paysimple_charges');
    expect(DIGEST_CASH_SQL).not.toMatch(/current_period_end - s\.started_at/);
  });

  it('counts only collected, non-staff charges, and subtracts refunds only against those', () => {
    expect(DIGEST_CASH_SQL).toContain('WHERE collected AND NOT staff');
    expect(DIGEST_CASH_SQL).toMatch(/r\.status = 'succeeded'\s+AND r\.paysimple_payment_id IN \(SELECT paysimple_payment_id FROM charges WHERE collected AND NOT staff\)/);
  });

  it('a plan counts as paying only if its latest charge was collected, found by plan, payment id or schedule', () => {
    expect(DIGEST_CASH_SQL).toContain('c.subscription_id = s.id');
    expect(DIGEST_CASH_SQL).toContain('c.paysimple_payment_id = s.paysimple_payment_id');
    expect(DIGEST_CASH_SQL).toContain('c.schedule_id = s.paysimple_schedule_id');
    expect(DIGEST_CASH_SQL).toMatch(/ORDER BY c\.payment_date DESC NULLS LAST[\s\S]*LIMIT 1\) IS TRUE/);
  });

  it('converts cents to dollars and reports when the ledger was refreshed', async () => {
    mockQuery.mockResolvedValue([row]);
    expect(await getDigestCash(NOW)).toEqual({
      netCollected: 25708, payingToday: 21, mrr: 3829, asOf: '2026-12-02T06:15:00.000Z',
    });
  });

  it('accepts a ledger synced exactly at the age limit, and refuses one a minute older', async () => {
    const at = (ms: number) => [{ ...row, synced_at: new Date(NOW - ms).toISOString() }];
    mockQuery.mockResolvedValueOnce(at(LEDGER_MAX_AGE_HOURS * 3_600_000));
    await expect(getDigestCash(NOW)).resolves.toBeTruthy();
    mockQuery.mockResolvedValueOnce(at(LEDGER_MAX_AGE_HOURS * 3_600_000 + 60_000));
    await expect(getDigestCash(NOW)).rejects.toMatchObject({ name: 'ContractViolation', message: expect.stringContaining('stale') });
  });

  it.each([
    ['an empty ledger', [{ ...row, ledger_rows: 0 }]],
    ['a ledger never synced', [{ ...row, synced_at: null }]],
    ['no row', []],
    ['null cash', [{ ...row, net_cents: null }]],
    ['unparseable MRR', [{ ...row, mrr_cents: 'n/a' }]],
  ])('%s is a ContractViolation, never a $0', async (_name, rows) => {
    mockQuery.mockResolvedValue(rows);
    await expect(getDigestCash(NOW)).rejects.toMatchObject({ name: 'ContractViolation' });
  });

  it('returns null and logs the error class when the query fails', async () => {
    const failure = new Error('connection dropped');
    failure.name = 'SequelizeConnectionError';
    mockQuery.mockRejectedValue(failure);
    expect(await getDigestCashOrNull()).toBeNull();
    expect(JSON.parse(errorSpy.mock.calls[0][0])).toMatchObject({
      event: 'digest_cash_failed', outcome: 'failure', error_class: 'SequelizeConnectionError',
    });
  });

  it('only reads, so running it twice gives the same result', async () => {
    mockQuery.mockResolvedValue([row]);
    expect(await getDigestCash(NOW)).toEqual(await getDigestCash(NOW));
    expect(DIGEST_CASH_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });
});
