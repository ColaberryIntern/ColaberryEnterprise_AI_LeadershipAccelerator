/**
 * SC9.3 integration tier (R5_DESIGN_NOTE.md D6): the demo gate against real Postgres rows. enterprise_intakes comes from
 * its model; startDemoOnce runs for real (its find, its conditional claim UPDATE, its record). Only the build door
 * (sbp/clientDemo) is faked and counted, so nothing is built.
 *
 * Running it: CI's integration tier gives this suite its own database. With no DATABASE_URL it SKIPS and says so.
 * Never point it at production: it creates and truncates a table.
 */
import type { ModelStatic, Model } from 'sequelize';

const mockStart = jest.fn();
const mockStatus = jest.fn();
jest.mock('../../sbp/clientDemo', () => ({ startClientDemo: (...a: unknown[]) => mockStart(...a), clientDemoStatus: (...a: unknown[]) => mockStatus(...a) }));
// No project yet: clientDemoView falls through to the intake's own words (a bare jest.fn() resolved undefined and read as "unknown").
const NO_PROJECT = { state: 'none', project_id: null, command_center_url: null, demo_url: null, product_demo_url: null, walkthrough_video_url: null, link_expires_at: null };

jest.setTimeout(120_000);
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[enterpriseIntakeDemoGate.integration] SKIPPED: no DATABASE_URL. It is NOT evidence that the demo gate holds unless it ran.');
}

describeIfDb('the demo starts only for a complete intake (real rows)', () => {
  let sequelize: import('sequelize').Sequelize;
  let demo: typeof import('../enterpriseIntakeDemo');
  let EnterpriseIntake: ModelStatic<Model> & { create: (v: Record<string, unknown>) => Promise<Model>; findByPk: (id: string) => Promise<Model | null> };
  const NOW = new Date();

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    demo = await import('../enterpriseIntakeDemo');
    EnterpriseIntake = (await import('../../../models/EnterpriseIntake')).default as unknown as typeof EnterpriseIntake;
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(EnterpriseIntake.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = { type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}) };
    }
    await sequelize.getQueryInterface().createTable(EnterpriseIntake.getTableName() as string, attrs as never);
  });
  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });
  beforeEach(async () => {
    await sequelize.query('TRUNCATE enterprise_intakes');
    mockStart.mockReset().mockResolvedValue({ ok: true, projectId: 'p-1', reused: false });
    mockStatus.mockReset().mockResolvedValue(NO_PROJECT);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  const intake = async (over: Record<string, unknown> = {}): Promise<string> => {
    const row = await EnterpriseIntake.create({
      status: 'form', full_name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', phone: '+12145550100', process: 'Estimates',
      service: 'build', understanding_id: '0d000000-0000-4000-8000-000000000001', interviewed_at: new Date(NOW.getTime() - 60_000), ...over,
    });
    return String(row.get('id'));
  };
  const read = async (id: string) => (await EnterpriseIntake.findByPk(id))!.get({ plain: true }) as Record<string, unknown>;

  it('incomplete (no phone): not due, nothing claimed, no build', async () => {
    const id = await intake({ phone: '' });
    expect(await demo.startDemoOnce(id, NOW)).toBe('not_due');
    const r = await read(id);
    expect(r.demo_attempts ?? 0).toBe(0);
    expect(r.demo_claimed_at).toBeNull();
    expect(r.demo_started_at).toBeNull();
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('complete with the interview and Build: started once; a second call starts nothing', async () => {
    const id = await intake();
    expect(await demo.startDemoOnce(id, NOW)).toBe('started');
    expect(await demo.startDemoOnce(id, NOW)).toBe('not_due');
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect((await read(id)).demo_started_at).not.toBeNull();
  });

  it('already started: unchanged by the rule, even if a column is empty', async () => {
    // On a whole second: the test table keeps whole seconds, and any rewrite by the rule would be NOW, an hour away.
    const started = new Date(Math.floor((NOW.getTime() - 3_600_000) / 1000) * 1000);
    const id = await intake({ process: '', demo_started_at: started });
    expect(await demo.startDemoOnce(id, NOW)).toBe('not_due');
    expect(new Date(String((await read(id)).demo_started_at)).getTime()).toBe(started.getTime());
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('what the client is told, from a real record: incomplete waits; incomplete and too old keeps its own words', async () => {
    const soon = await intake({ phone: '' });
    const old = await intake({ phone: '', email: 'old@example.com', interviewed_at: new Date(NOW.getTime() - demo.DEMO_LOOKBACK_MS - 60_000) });
    const view = async (id: string) => demo.clientDemoView((await EnterpriseIntake.findByPk(id)) as never, NOW);
    expect(await view(soon)).toMatchObject({ state: 'waiting', message: 'It starts when the intake is complete.' });
    expect((await view(old)).message).toBe('No demo was started for this client, and none will be started automatically.');
  });

  it('the sweep starts only the complete one', async () => {
    await intake({ company: '' });
    const ok = await intake({ email: 'lee@example.com' });
    expect(await demo.syncClientDemos(50, NOW)).toEqual({ started: 1, refused: 0, failed: 0 });
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect((await read(ok)).demo_started_at).not.toBeNull();
  });
});
