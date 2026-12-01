const mockQuery = jest.fn();
jest.mock('../../config/database', () => ({
  sequelize: { query: (...args: unknown[]) => mockQuery(...args) },
}));

import { DIGEST_CASH_SQL, getDigestCash, getDigestCashOrNull } from '../digestCashService';
import { COLLECTED_CTE, PAYING_MEMBERS_CTE, collectedCentsFor } from '../marketing/payingMembersSql';

const row = { net_cents: 123456, paying_today: 7, mrr: 890.126 };

describe('digestCashService', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    mockQuery.mockReset();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('reuses the shared cash and paying-member SQL rather than restating it', () => {
    expect(DIGEST_CASH_SQL).toContain(PAYING_MEMBERS_CTE);
    expect(DIGEST_CASH_SQL).toContain(COLLECTED_CTE);
    expect(DIGEST_CASH_SQL).toContain(collectedCentsFor('p.email'));
  });

  it('counts each person once, from every source that feeds their net cash', () => {
    for (const source of ['terms', 'paid_enrollment', 'deposits', 'refunded']) {
      expect(DIGEST_CASH_SQL).toContain(`SELECT email FROM ${source}`);
    }
    expect(DIGEST_CASH_SQL).not.toMatch(/UNION ALL SELECT email FROM (paid_enrollment|deposits|refunded)/);
  });

  it('converts cents to dollars and rounds MRR', async () => {
    mockQuery.mockResolvedValue([row]);
    expect(await getDigestCash()).toEqual({ netCollected: 1234.56, payingToday: 7, mrr: 890.13 });
  });

  it('accepts numeric strings, and a real zero', async () => {
    mockQuery.mockResolvedValue([{ net_cents: '0', paying_today: '0', mrr: '0' }]);
    expect(await getDigestCash()).toEqual({ netCollected: 0, payingToday: 0, mrr: 0 });
  });

  it.each([
    ['no row', []],
    ['null cash', [{ ...row, net_cents: null }]],
    ['null paying count', [{ ...row, paying_today: null }]],
    ['unparseable MRR', [{ ...row, mrr: 'n/a' }]],
  ])('%s is a ContractViolation, never a $0', async (_name, rows) => {
    mockQuery.mockResolvedValue(rows);
    await expect(getDigestCash()).rejects.toMatchObject({ name: 'ContractViolation' });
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
    expect(await getDigestCash()).toEqual(await getDigestCash());
    expect(DIGEST_CASH_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });
});
