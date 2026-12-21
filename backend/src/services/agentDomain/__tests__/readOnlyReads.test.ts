/**
 * readOnlyReads (CC-20261221-wbaz): the guarantee behind "keep them read-only" for Ellis's task 2 and 3 tools.
 * Postgres only honours SET TRANSACTION READ ONLY as the transaction's first statement, so order is the contract.
 */
const mockQuery = jest.fn().mockResolvedValue([]);
const mockTransaction = jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn({ id: 't' }));
jest.mock('../../../config/database', () => ({
  sequelize: { query: (...a: unknown[]) => mockQuery(...a), transaction: (fn: (t: unknown) => Promise<unknown>) => mockTransaction(fn) },
}));

import { inReadOnlyTransaction, READ_TIMEOUT_MS } from '../readOnlyReads';

beforeEach(() => { mockQuery.mockClear(); mockTransaction.mockClear(); });

describe('inReadOnlyTransaction', () => {
  it('first marks the transaction READ ONLY, then sets the statement timeout, then runs the reads in it', async () => {
    const out = await inReadOnlyTransaction(async (t) => { await mockQuery('SELECT 1', { transaction: t }); return 'answer'; });
    expect(out).toBe('answer');
    expect(mockQuery.mock.calls.map((c) => c[0])).toEqual(['SET TRANSACTION READ ONLY', `SET LOCAL statement_timeout = ${READ_TIMEOUT_MS}`, 'SELECT 1']);
    for (const c of mockQuery.mock.calls) expect(c[1]).toEqual({ transaction: { id: 't' } });
  });

  it('boundary: a fractional or zero timeout is floored to a whole number of at least 1 ms (never "0" = no limit)', async () => {
    await inReadOnlyTransaction(async () => null, 0.4);
    expect(mockQuery.mock.calls[1][0]).toBe('SET LOCAL statement_timeout = 1');
  });

  it('failure path: an error inside the reads propagates, so the transaction rolls back and the tool reports it', async () => {
    await expect(inReadOnlyTransaction(async () => { throw new Error('cannot execute INSERT in a read-only transaction'); }))
      .rejects.toThrow(/read-only/);
  });
});
