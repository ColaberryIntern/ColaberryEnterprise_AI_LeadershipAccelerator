/**
 * activateKillSwitch against a REAL Postgres (the CI integration tier). The bug this guards against
 * was valid TypeScript and passed every mocked test: only Postgres rejects `= ANY('a', 'b')`.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts launchSafety.killSwitchActivation.integration
 * Without DATABASE_URL it SKIPS, loudly. NEVER point it at production or any shared database:
 * it creates and drops tables and turns the kill switch on.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[launchSafety.killSwitchActivation.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('activateKillSwitch against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let L: typeof import('../launchSafety');
  let ledgerTable: string;
  let err: jest.SpyInstance;
  const q = (sql: string) => sequelize.query(sql, { logging: false });
  const rows = async (sql: string) => (await q(sql))[0] as Array<Record<string, unknown>>;
  const enabled = async () => (await rows('SELECT name FROM ai_agents WHERE enabled ORDER BY name')).map((x) => x.name);
  const statuses = async () => (await rows('SELECT status FROM campaigns ORDER BY id')).map((x) => x.status);

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    const exists = await rows("SELECT to_regclass('public.ai_agents') AS agents, to_regclass('public.campaigns') AS campaigns, to_regclass('public.system_settings') AS settings");
    if (exists[0].agents || exists[0].campaigns || exists[0].settings) throw new Error('Refusing to run: this database already has real tables. Use an empty one.');
    L = await import('../launchSafety');
  });

  beforeEach(async () => {
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const SystemSetting = (await import('../../models/SystemSetting')).default;
    const EventLedger = (await import('../../models/EventLedger')).default;
    const AiSystemEvent = (await import('../../models/AiSystemEvent')).default;
    ledgerTable = String(EventLedger.getTableName());
    for (const model of [SystemSetting, EventLedger, AiSystemEvent]) await model.sync({ force: true, logging: false });
    await q('DROP TABLE IF EXISTS ai_agents; DROP TABLE IF EXISTS campaigns');
    // Only the columns the two UPDATEs use, with production's types.
    await q('CREATE TABLE ai_agents (name TEXT, category VARCHAR(50), enabled BOOLEAN, updated_at TIMESTAMPTZ)');
    await q('CREATE TABLE campaigns (id INT, status VARCHAR(50), updated_at TIMESTAMPTZ)');
    for (const c of L.OUTBOUND_AGENT_CATEGORIES) await q(`INSERT INTO ai_agents VALUES ('${c}', '${c}', true, NULL)`);
    await q("INSERT INTO ai_agents VALUES ('already-off', 'outbound', false, NULL), ('reports', 'reporting', true, NULL)");
    await q("INSERT INTO campaigns VALUES (1, 'active', NULL), (2, 'draft', NULL), (3, 'active', NULL)");
  });
  afterEach(() => err.mockRestore());
  afterAll(async () => { await sequelize.close(); });

  it('disables every listed category, pauses active campaigns, and leaves the rest alone', async () => {
    const r = await L.activateKillSwitch('drill', 'test');
    expect(r).toEqual({ active: true, campaigns_paused: 2, agents_disabled: L.OUTBOUND_AGENT_CATEGORIES.length, failed_steps: [] });
    expect(await enabled()).toEqual(['reports']);
    expect(await statuses()).toEqual(['paused', 'draft', 'paused']);
    expect(await L.isKillSwitchActiveStrict()).toBe(true);
  });

  it('activating twice ends in the same state and changes nothing more', async () => {
    await L.activateKillSwitch('drill', 'test');
    expect(await L.activateKillSwitch('drill', 'test')).toEqual({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
    expect(await enabled()).toEqual(['reports']);
  });

  it('a real failure in one step does not stop the next, and activating again finishes the job', async () => {
    await q('ALTER TABLE campaigns RENAME TO campaigns_away');
    expect(await L.activateKillSwitch('drill', 'test')).toMatchObject({ active: true, failed_steps: ['pause_campaigns'] });
    expect(await enabled()).toEqual(['reports']);
    await q('ALTER TABLE campaigns_away RENAME TO campaigns');
    expect(await L.activateKillSwitch('drill', 'test')).toMatchObject({ active: true, campaigns_paused: 2, failed_steps: [] });
  });

  it('a lost history table leaves the flag on and still stops everything', async () => {
    await q(`DROP TABLE "${ledgerTable}"`);
    expect(await L.activateKillSwitch('drill', 'test')).toMatchObject({ active: true, campaigns_paused: 2, failed_steps: ['record_flag_change'] });
    expect(await enabled()).toEqual(['reports']);
  });
});
