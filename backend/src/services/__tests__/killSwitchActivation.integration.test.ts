/**
 * activateKillSwitch against a REAL Postgres (the CI integration tier): the SQL Postgres used to
 * reject, plus real locks and a full connection pool, which mocks cannot reproduce.
 *
 *   DATABASE_URL=postgres://.../test_killswitch npx jest -c jest.config.ts killSwitchActivation.integration
 * Without DATABASE_URL it SKIPS, loudly. It drops tables and turns the kill switch on, so it refuses
 * any database whose name does not start with "test_" or that already has one of its tables.
 */
import type { Transaction } from 'sequelize';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[killSwitchActivation.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('activateKillSwitch against Postgres', () => {
  const TABLES = ['ai_agents', 'campaigns', 'system_settings', 'event_ledger', 'ai_system_events'];
  const LIMITS = { lockMs: 300, statementMs: 1_000, deadlineMs: 3_000 };
  let sequelize: import('sequelize').Sequelize;
  let K: typeof import('../killSwitchActivation');
  let categories: string[];
  let err: jest.SpyInstance | undefined;
  const held: Transaction[] = [];
  const q = (sql: string, transaction?: Transaction) => sequelize.query(sql, { logging: false, transaction });
  const rows = async (sql: string) => (await q(sql))[0] as Array<Record<string, unknown>>;
  const enabled = async () => (await rows('SELECT name FROM ai_agents WHERE enabled ORDER BY name')).map((x) => x.name);
  const statuses = async () => (await rows('SELECT status FROM campaigns ORDER BY id')).map((x) => x.status);
  const flag = async () => (await rows("SELECT value FROM system_settings WHERE key = 'system_kill_switch'"))[0]?.value;
  const hold = async (sql: string) => { const t = await sequelize.transaction(); held.push(t); await q(sql, t); };
  const release = async () => { for (const t of held.splice(0)) await t.rollback(); };
  const activate = () => K.activateKillSwitch('drill', 'test', LIMITS);

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    const [{ db }] = await rows('SELECT current_database() AS db');
    if (!/^test_/.test(String(db))) throw new Error('Refusing to run: the database name must start with "test_".');
    // Not `SELECT table_name FROM information_schema.tables`: Sequelize reshapes that exact query's result.
    const found = await rows(`SELECT t.table_name AS found FROM information_schema.tables t WHERE t.table_name IN ('${TABLES.join("','")}')`);
    if (found.length) throw new Error('Refusing to run: this database already has tables this test would drop. Use an empty one.');
    K = await import('../killSwitchActivation');
    categories = [...(await import('../launchSafety')).OUTBOUND_AGENT_CATEGORIES];
  });

  beforeEach(async () => {
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const models = [(await import('../../models/SystemSetting')).default, (await import('../../models/EventLedger')).default, (await import('../../models/AiSystemEvent')).default];
    expect(models.map((x) => String(x.getTableName())).every((n) => TABLES.includes(n))).toBe(true); // all covered by the guard
    for (const model of models) await model.sync({ force: true, logging: false });
    await q('DROP TABLE IF EXISTS ai_agents; DROP TABLE IF EXISTS campaigns');
    // Only the columns the two UPDATEs touch, plus a name or id. The touched ones use production's
    // types and NOT NULLs (read 2026-11-30).
    await q('CREATE TABLE ai_agents (name TEXT, category VARCHAR(50), enabled BOOLEAN NOT NULL, updated_at TIMESTAMPTZ)');
    await q('CREATE TABLE campaigns (id INT, status VARCHAR(20) NOT NULL, updated_at TIMESTAMPTZ)');
    for (const c of categories) await q(`INSERT INTO ai_agents VALUES ('${c}', '${c}', true, NULL)`);
    await q("INSERT INTO ai_agents VALUES ('already-off', 'outbound', false, NULL), ('reports', 'reporting', true, NULL)");
    await q("INSERT INTO campaigns VALUES (1, 'active', NULL), (2, 'draft', NULL), (3, 'active', NULL)");
    await q("INSERT INTO system_settings (id, key, value) VALUES (gen_random_uuid(), 'system_kill_switch', 'false')");
  });
  afterEach(async () => { await release(); err?.mockRestore(); });
  afterAll(async () => { await sequelize.close(); });

  it('sets the flag, disables every listed category, pauses active campaigns, and leaves the rest alone', async () => {
    expect(await activate()).toEqual({ active: true, campaigns_paused: 2, agents_disabled: categories.length, failed_steps: [] });
    expect([await enabled(), await statuses(), await flag()]).toEqual([['reports'], ['paused', 'draft', 'paused'], true]);
    expect(await rows("SELECT event_type, entity_id, payload->>'old_value' AS old FROM event_ledger WHERE event_type LIKE 'setting_%'")).toEqual([{ event_type: 'setting_changed', entity_id: 'system_kill_switch', old: 'false' }]);
    expect(await rows("SELECT details->>'reason' AS reason, details->>'active' AS active FROM ai_system_events")).toEqual([{ reason: 'drill', active: 'true' }]);
  });

  it('works when the flag has no row yet', async () => {
    await q('DELETE FROM system_settings');
    expect(await activate()).toMatchObject({ active: true, failed_steps: [] });
    expect(await flag()).toBe(true);
  });

  it('activating twice ends in the same state and changes nothing more', async () => {
    await activate();
    expect(await activate()).toEqual({ active: true, campaigns_paused: 0, agents_disabled: 0, failed_steps: [] });
    expect([await enabled(), await flag()]).toEqual([['reports'], true]);
  });

  it('a LOCKED campaign is cancelled and reported; the flag and agents are still done, and a retry finishes', async () => {
    await hold('SELECT 1 FROM campaigns WHERE id = 1 FOR UPDATE');
    const started = Date.now();
    expect(await activate()).toEqual({ active: true, campaigns_paused: 0, agents_disabled: categories.length, failed_steps: ['pause_campaigns'] });
    expect(Date.now() - started).toBeLessThan(LIMITS.deadlineMs); // cancelled by Postgres, not by the deadline
    expect([await enabled(), await statuses()]).toEqual([['reports'], ['active', 'draft', 'active']]);
    expect(err!.mock.calls.flat().join('\n')).toContain('"step":"pause_campaigns","error_class":"TimeoutError"');
    await release();
    expect(await activate()).toMatchObject({ active: true, campaigns_paused: 2, failed_steps: [] });
  });

  it('a LOCKED flag row: campaigns and agents are still stopped, and the flag is reported off', async () => {
    await hold("SELECT 1 FROM system_settings WHERE key = 'system_kill_switch' FOR UPDATE");
    expect(await activate()).toEqual({ active: false, campaigns_paused: 2, agents_disabled: categories.length, failed_steps: ['set_flag'] });
    await release();
    expect(await flag()).toBe(false); // the cancelled write did not land later
  });

  it('an unreadable flag is unknown, never on, and the other steps still run', async () => {
    await hold('LOCK TABLE system_settings IN ACCESS EXCLUSIVE MODE');
    expect(await activate()).toEqual({ active: null, campaigns_paused: 2, agents_disabled: categories.length, failed_steps: ['set_flag'] });
  });

  it('a locked ai_system_events table only costs record_event', async () => {
    await hold('LOCK TABLE ai_system_events IN ACCESS EXCLUSIVE MODE');
    expect(await activate()).toEqual({ active: true, campaigns_paused: 2, agents_disabled: categories.length, failed_steps: ['record_event'] });
  });

  // Stop guard R2 (D21): the snapshot shares the pause's transaction, so a locked ledger means
  // NO pause rather than a pause with no record of which campaigns it paused.
  it('a locked event_ledger fails pause_campaigns as a whole: no campaign paused without a snapshot', async () => {
    await hold('LOCK TABLE event_ledger IN ACCESS EXCLUSIVE MODE');
    const r = await activate();
    expect(r).toMatchObject({ active: true, campaigns_paused: 0, agents_disabled: categories.length });
    expect([...r.failed_steps].sort()).toEqual(['pause_campaigns', 'record_flag_change']);
    await release();
    expect(await statuses()).toEqual(['active', 'draft', 'active']);
    expect(await rows("SELECT 1 FROM event_ledger WHERE event_type = 'kill_switch_campaign_snapshot'")).toEqual([]);
  });

  it('the snapshot names exactly the campaigns paused; activating again adds an empty one and keeps the first', async () => {
    await activate();
    const snaps = async () => rows("SELECT entity_id, payload FROM event_ledger WHERE event_type = 'kill_switch_campaign_snapshot' ORDER BY created_at");
    const [first] = await snaps();
    const ids = (first.payload as { campaigns: Array<{ id: string }> }).campaigns.map((c) => c.id).sort();
    expect(ids).toEqual(['1', '3']);
    expect((first.payload as { activation_id: string }).activation_id).toBe(first.entity_id);
    const [{ aid }] = await rows("SELECT details->>'activation_id' AS aid FROM ai_system_events");
    expect(aid).toBe(first.entity_id);
    await activate();
    const both = await snaps();
    expect(both).toHaveLength(2);
    expect(both[0]).toEqual(first);
    expect((both[1].payload as { campaigns: unknown[] }).campaigns).toEqual([]);
  });

  it('with every connection busy it still answers, and nothing is applied late', async () => {
    for (let i = 0; i < 20; i++) held.push(await sequelize.transaction()); // the whole pool (config/database.ts)
    const started = Date.now();
    const r = await K.activateKillSwitch('drill', 'test', { ...LIMITS, deadlineMs: 400 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(r).toMatchObject({ active: null, campaigns_paused: 0, agents_disabled: 0 });
    expect([...r.failed_steps].sort()).toEqual(['disable_agents', 'pause_campaigns', 'record_event', 'set_flag']);
    await release(); // the abandoned steps get their connections now
    await new Promise((resolve) => { setTimeout(resolve, 1_500); });
    expect([await statuses(), await flag()]).toEqual([['active', 'draft', 'active'], false]);
    expect((await enabled()).length).toBe(categories.length + 1);
    expect(await rows('SELECT 1 FROM ai_system_events')).toEqual([]);
  });
});
