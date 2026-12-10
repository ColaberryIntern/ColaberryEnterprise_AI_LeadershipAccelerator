/**
 * GP5.5 (CC-20261205-sch1): the retired rule against a REAL Postgres (sqlRetiredIds / RETIRED_SQL).
 *   - OLMS: the project's own head no_bid, and a sibling entity's head for the same opportunity also no_bid → retired.
 *   - The project's own head bid, a sibling entity's head no_bid → NOT retired.
 *   - A superseded no_bid under a current bid head → NOT retired.
 *   - No qualification row → NOT retired.
 *   - A head that does not carry the delivery project id still decides it (the chain is followed by opportunity + entity).
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts govRetired.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops a table. CI gives every
 * integration suite its own database (scripts/ci/runIntegrationSuites.js).
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[govRetired.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

const T = '99999999-9999-4999-8999-999999999999';
const OLMS = 'a1111111-1111-4111-8111-111111111111', SIB_PASS = 'a2222222-2222-4222-8222-222222222222', REVIVED = 'a3333333-3333-4333-8333-333333333333';
const NOROW = 'a4444444-4444-4444-8444-444444444444', MOVED = 'a5555555-5555-4555-8555-555555555555';
const id = (n: number) => `b${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

describeIfDb('govRetired SQL against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let R: typeof import('../govRetired');
  const run = (sql: string, replacements: Record<string, unknown> = {}) => sequelize.query(sql, { replacements });
  const row = (n: number, opp: string, entity: string, pid: string | null, decision: string, version: number, supersededBy: number | null) =>
    run(`INSERT INTO gov_qualifications (id, tenant_id, bidding_entity, canonical_opportunity_id, delivery_project_id, decision, version, superseded_by_id)
      VALUES (:id, :t, :entity, :opp, :pid, :decision, :version, :sup)`,
    { id: id(n), t: T, entity, opp, pid, decision, version, sup: supersededBy == null ? null : id(supersededBy) });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const [[{ d }]] = (await sequelize.query('SELECT current_database() AS d')) as [Array<{ d: string }>, unknown];
    if (/prod/i.test(d)) throw new Error(`Refusing to run against ${d}`);
    R = await import('../govRetired');
    await run(`CREATE TABLE IF NOT EXISTS gov_qualifications (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, bidding_entity text NOT NULL,
      canonical_opportunity_id text NOT NULL, delivery_project_id uuid, decision text NOT NULL, version int NOT NULL, superseded_by_id uuid)`);
    // OLMS: both entities' heads are no_bid; the project's own head is one of them.
    await row(1, 'opp-olms', 'colaberry', OLMS, 'no_bid', 1, null);
    await row(2, 'opp-olms', 'novedea', null, 'no_bid', 1, null);
    // Own head bid, a sibling entity's head no_bid → not retired.
    await row(3, 'opp-sib', 'colaberry', SIB_PASS, 'bid', 1, null);
    await row(4, 'opp-sib', 'novedea', null, 'no_bid', 1, null);
    // A superseded no_bid under a current bid head → not retired.
    await row(5, 'opp-rev', 'colaberry', REVIVED, 'no_bid', 1, 6);
    await row(6, 'opp-rev', 'colaberry', REVIVED, 'bid', 2, null);
    // The project's id is only on an old version; the current head (no project id) is no_bid → retired.
    await row(7, 'opp-moved', 'colaberry', MOVED, 'bid', 1, 8);
    await row(8, 'opp-moved', 'colaberry', null, 'no_bid', 2, null);
  });
  afterAll(async () => {
    await run('DROP TABLE IF EXISTS gov_qualifications CASCADE');
    await sequelize.close();
  });

  it('retires exactly the projects whose own chain head is no_bid', async () => {
    const out = await R.sqlRetiredIds([OLMS, SIB_PASS, REVIVED, NOROW, MOVED]);
    expect(out.sort()).toEqual([OLMS, MOVED].sort());
  });

  it('through the filter: OLMS leaves, the sibling-pass contract stays, one read', async () => {
    const cards = [OLMS, SIB_PASS, REVIVED, NOROW].map((projectId) => ({ projectId }));
    const read = jest.fn((ids: string[]) => R.sqlRetiredIds(ids));
    const out = await R.withoutRetired(cards, (c) => c.projectId, read, jest.fn());
    expect(out.map((c) => c.projectId)).toEqual([SIB_PASS, REVIVED, NOROW]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('an empty list reads nothing', async () => {
    expect(await R.sqlRetiredIds([])).toEqual([]);
  });
});
