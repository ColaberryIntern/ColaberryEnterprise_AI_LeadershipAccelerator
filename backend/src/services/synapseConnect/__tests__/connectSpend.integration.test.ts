/**
 * SC3.4 integration tier: spentTodayUsd against real Postgres. Checks the Central-midnight boundary (including a
 * daylight saving day), the prefix match (and that LIKE's _ wildcard is escaped), unpriced successful rows counting at
 * the reservation, and failed unpriced rows counting at zero.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-spend -p 55452:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55452/postgres npx jest connectSpend.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates ai_events.
 */
// A module, not a script: without this, HAS_DB and describeIfDb would share global scope with other integration suites.
export {};

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[connectSpend.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the spend query is right unless it ran.');
}

describeIfDb('spentTodayUsd against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let spend: typeof import('../connectSpend');

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    spend = await import('../connectSpend');
    await sequelize.query(`CREATE TABLE IF NOT EXISTS ai_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workflow_id varchar(100), cost_usd numeric(12,6),
      outcome varchar(20) NOT NULL DEFAULT 'success', created_at timestamptz DEFAULT now())`);
  });
  beforeEach(async () => { await sequelize.query('TRUNCATE ai_events'); });
  afterAll(async () => { await sequelize.close(); });

  const row = (workflow: string, cost: number | null, at: string, outcome = 'success') =>
    sequelize.query('INSERT INTO ai_events (workflow_id, cost_usd, outcome, created_at) VALUES (:workflow, :cost, :outcome, :at)', {
      replacements: { workflow, cost, outcome, at },
    });

  it('sums Connect rows since midnight Central only', async () => {
    // 2027-01-15 is CST (UTC-6): midnight Central = 06:00Z.
    await row('synapse_connect_answer', 0.5, '2027-01-15T05:59:59Z'); // 11:59:59 pm the day before: excluded
    await row('synapse_connect_answer', 1.25, '2027-01-15T06:00:00Z'); // midnight: included
    await row('synapse_connect_card', 2, '2027-01-15T18:00:00Z'); // included
    await row('weekly_live_studio', 4, '2027-01-15T18:00:00Z'); // other workflow: excluded
    await row('synapseXconnect_answer', 8, '2027-01-15T18:00:00Z'); // would match an unescaped LIKE: excluded
    await row('synapse_connect_answer', 16, '2027-01-15T20:00:00Z'); // after "now": excluded
    expect(await spend.spentTodayUsd(0.07, new Date('2027-01-15T19:00:00Z'))).toBeCloseTo(3.25, 6);
  });

  it('uses CDT midnight in summer (UTC-5)', async () => {
    await row('synapse_connect_answer', 1, '2027-07-01T04:59:00Z'); // 11:59 pm CDT the day before
    await row('synapse_connect_answer', 2, '2027-07-01T05:00:00Z'); // midnight CDT
    expect(await spend.spentTodayUsd(0.07, new Date('2027-07-01T12:00:00Z'))).toBeCloseTo(2, 6);
  });

  it('counts an unpriced success at the reservation and an unpriced failure at zero', async () => {
    await row('synapse_connect_answer', null, '2027-01-15T15:00:00Z', 'success');
    await row('synapse_connect_answer', null, '2027-01-15T15:01:00Z', 'failure');
    await row('synapse_connect_answer', 0.01, '2027-01-15T15:02:00Z', 'failure');
    expect(await spend.spentTodayUsd(0.07, new Date('2027-01-15T19:00:00Z'))).toBeCloseTo(0.08, 6);
  });

  it('is zero on an empty day', async () => {
    expect(await spend.spentTodayUsd(0.07, new Date('2027-01-15T19:00:00Z'))).toBe(0);
  });
});
