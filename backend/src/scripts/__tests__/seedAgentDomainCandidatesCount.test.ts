/**
 * The seeder's write counter, which was wrong in production and reported zero for a run that
 * wrote all 48 rows.
 *
 * ## What actually went wrong, and why no existing test saw it
 *
 * `sequelize.query(sql, { bind })` with NO `type` makes Sequelize infer the query type from the
 * statement. For an INSERT it resolves to `[insertId, affectedRows]`, so the second element is a
 * NUMBER. The old code read `.rowCount` off it, got `undefined`, and `?? 0` turned every insert
 * into a reported zero.
 *
 * Nothing caught it because every existing test asserted the SQL text and the bind array -- both
 * of which were correct. The defect lived entirely in how the driver's reply was interpreted, and
 * a test that never executes a query cannot see that.
 *
 * So these tests pin the two things that actually matter:
 *   1. the statement asks the DATABASE for the answer (RETURNING), rather than trusting metadata
 *   2. the count is derived from the returned ROWS, so a conflict counts as zero and an insert
 *      counts as one -- asserted by driving a fake query through both cases
 *
 * ## The helper is required, not optional
 *
 * `seedOneForTest` is exported from the script on purpose. An earlier draft of this file guarded
 * every assertion with `if (!seeder.seedOneForTest) return`, which would have passed cleanly if
 * the export were ever removed -- a test that cannot fail is not a test.
 *
 * ## Why the fake returns an array
 *
 * With `type: QueryTypes.SELECT` Sequelize resolves to the rows themselves. The fake mirrors that
 * exactly: `[]` for a row that conflicted, `[{ id }]` for one that was inserted. If the production
 * call ever loses its `type`, the shape changes and these tests fail -- which is the point.
 */
import { QueryTypes } from 'sequelize';

const query = jest.fn();
const transaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({ fake: 'tx' }));

jest.mock('../../config/database', () => ({
  sequelize: {
    query: (...args: unknown[]) => query(...args),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => transaction(fn),
    close: jest.fn(),
  },
}));

// Imported after the mock, so the module binds to the fake.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const seeder = require('../seedAgentDomainCandidates') as {
  CANDIDATE_INSERT_SQL: string;
  seedOneForTest: (rows: readonly unknown[]) => Promise<number>;
};

describe('the seeder asks the database how many rows it wrote', () => {
  beforeEach(() => {
    query.mockReset();
    transaction.mockClear();
  });

  it('the insert statement RETURNS the row, which is what makes the count measurable', () => {
    // Without RETURNING there is nothing to count, and the only remaining source of truth is the
    // driver's metadata -- which is exactly what was wrong.
    expect(seeder.CANDIDATE_INSERT_SQL).toMatch(/RETURNING\s+id/i);
    // And it must still be the idempotent form: RETURNING without ON CONFLICT would throw on a
    // re-run instead of reporting zero.
    expect(seeder.CANDIDATE_INSERT_SQL).toMatch(/ON CONFLICT \(domain_key, title\) DO NOTHING/i);
  });

  it('counts a conflicting insert as zero and a real insert as one, from the returned rows', async () => {
    // Two rows: the first is inserted (one row back), the second conflicts (no rows back).
    query
      .mockResolvedValueOnce([{ id: 'a1' }])
      .mockResolvedValueOnce([]);

    const written = await seeder.seedOneForTest([
      { domain_key: 'recruiting', title: 'one', source: 'research', source_note: 'n', product_state: 'unchecked' },
      { domain_key: 'recruiting', title: 'two', source: 'research', source_note: 'n', product_state: 'unchecked' },
    ]);

    expect(written).toBe(1);

    // And the call must carry the SELECT type, because that is what makes the reply an array of
    // rows. Lose it and `written` silently becomes a count of array-destructured metadata again.
    for (const call of query.mock.calls) {
      expect((call[1] as { type?: unknown }).type).toBe(QueryTypes.SELECT);
    }
  });

  it('a number in place of a row array counts as zero rather than throwing a wrong number', async () => {
    // This is the OLD driver shape: `[insertId, affectedRows]`. It must not be read as "1 written"
    // just because the array has a length.
    query.mockResolvedValueOnce(1 as unknown as []);
    await expect(
      seeder.seedOneForTest([
        { domain_key: 'recruiting', title: 'x', source: 'research', source_note: 'n', product_state: 'unchecked' },
      ]),
    ).resolves.toBe(0);
  });
});
