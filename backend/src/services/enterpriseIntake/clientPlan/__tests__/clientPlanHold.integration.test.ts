/**
 * The hold itself, on real Postgres: a plan written for a client is a newer DRAFT, their portal still reads the demo
 * plan, no task exists, two runs at once write one plan, and a run that lost its claim writes nothing. Only the model
 * is a fake. CI's integration tier gives this suite its own database; with no DATABASE_URL it SKIPS and says so.
 */
const mockDecompose = jest.fn();
jest.mock('../../../sbp/decomposeService', () => ({ decomposeBuild: (...a: any[]) => mockDecompose(...a) }));
jest.mock('../../../sbp/planRepair', () => ({ gateAndRepair: async (plan: any) => ({ plan, gate: { ok: true, violations: [] } }) }));
jest.mock('../../../sbp/scopeAgents', () => ({ agentScopingEnabledFor: () => false, scopeAgents: jest.fn() }));
jest.mock('../../../alertService', () => ({ emitAlert: jest.fn(async () => undefined) }));

export {}; // a module of its own, so its names do not collide with the other suites
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[clientPlanHold.integration] SKIPPED: no DATABASE_URL. It is NOT evidence that a client plan is held unless it ran.');
}
jest.setTimeout(120_000);

const P = '61111111-1111-4111-8111-111111111111';
const E = '62222222-2222-4222-8222-222222222222';

describeIfDb('a client plan is held (real rows)', () => {
  let sequelize: import('sequelize').Sequelize;
  let EnterpriseIntake: any;
  let Understanding: any;
  let gen: typeof import('../clientPlanGenerate');
  let plans: typeof import('../../../sbp/planStore');
  let intakeId = '';
  let demoSha = '';
  const planOf = (descriptor: string): any => ({ project_name: 'P', descriptor, requirements: [], releases: [], stories: [] });
  const scalar = async (sql: string) => Number(((await sequelize.query(sql))[0] as any)[0].n);
  const tableFor = async (model: any) => {
    const attrs: Record<string, any> = {};
    for (const [key, a] of Object.entries<any>(model.getAttributes())) {
      attrs[String(a.field ?? key)] = { type: a.type, allowNull: a.allowNull, primaryKey: a.primaryKey, ...(a.defaultValue !== undefined ? { defaultValue: a.defaultValue } : {}) };
    }
    await sequelize.getQueryInterface().createTable(model.getTableName(), attrs);
  };

  beforeAll(async () => {
    for (const m of ['log', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
    ({ sequelize } = await import('../../../../config/database'));
    EnterpriseIntake = (await import('../../../../models/EnterpriseIntake')).default;
    Understanding = (await import('../../../../models/ProjectUnderstandingRecord')).default;
    gen = await import('../clientPlanGenerate');
    plans = await import('../../../sbp/planStore');
    await sequelize.query('CREATE TABLE projects (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE enrollments (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE student_tasks (id SERIAL PRIMARY KEY, project_id UUID, story_id TEXT)');
    await sequelize.query(`INSERT INTO projects VALUES ('${P}')`);
    await sequelize.query(`INSERT INTO enrollments VALUES ('${E}')`);
    await tableFor(EnterpriseIntake);
    await tableFor(Understanding);
    await (await import('../../../../db/ensureSbpSchema')).ensureSbpSchema();
    const u = await Understanding.create({ source: 'chat', source_ref: 'r', status: 'extracted', title: 'Quote desk', items: [], build_handoff: { project_id: P, enrollment_id: E } });
    const i = await EnterpriseIntake.create({ status: 'interviewed', full_name: 'Dana Reyes', email: 'dana@example.com', company: 'Reyes Builders', service: 'build', understanding_id: u.id, interviewed_at: new Date(), researched_at: new Date(), transcript: 'slow quotes' });
    intakeId = i.id;
    const demo = await plans.savePlanDraft(P, planOf('demo'), { gate: { ok: true, violations: [] } as any });
    await plans.publishPlan(P, demo.version, demo.plan_sha256);
    demoSha = demo.plan_sha256;
  });
  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });
  const answer = (d: string) => ({ plan: planOf(d), attempts: 1, model: 'm', client: {} });

  it('saves a newer draft; the published plan is still the demo and the board is empty', async () => {
    mockDecompose.mockResolvedValue(answer('full plan'));
    await expect(gen.generateClientPlan(intakeId)).resolves.toBe('ready');
    expect((await plans.getPublishedPlan(P))?.plan_sha256).toBe(demoSha);
    expect(await plans.getPlan(P)).toMatchObject({ version: 2, status: 'draft' });
    expect(await scalar('SELECT count(*) AS n FROM student_tasks')).toBe(0);
    const row = await EnterpriseIntake.findByPk(intakeId);
    expect(row.client_plan).toMatchObject({ status: 'ready', version: 2 });
    expect([row.client_plan_claimed_at, row.client_plan_attempts]).toEqual([null, 1]);
  });
  it('two runs at once write one plan', async () => {
    const before = await scalar('SELECT count(*) AS n FROM build_plans');
    const out = await Promise.all([gen.generateClientPlan(intakeId, { auto: false }), gen.generateClientPlan(intakeId, { auto: false })]);
    expect(out.sort()).toEqual(['ready', 'running']);
    expect(await scalar('SELECT count(*) AS n FROM build_plans')).toBe(before + 1);
  });
  it('a slow run whose claim was taken over writes nothing', async () => {
    const before = await scalar('SELECT count(*) AS n FROM build_plans');
    let finish!: (v: unknown) => void;
    const callsBefore = mockDecompose.mock.calls.length;
    mockDecompose.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const slow = gen.generateClientPlan(intakeId, { auto: false });
    while (mockDecompose.mock.calls.length === callsBefore) await new Promise((r) => setTimeout(r, 20));
    await sequelize.query(`UPDATE enterprise_intakes SET client_plan_claimed_at = now() - interval '46 minutes'`);
    mockDecompose.mockResolvedValue(answer('newer'));
    await expect(gen.generateClientPlan(intakeId, { auto: false })).resolves.toBe('ready');
    finish(answer('old and slow'));
    await expect(slow).resolves.toBe('discarded');
    expect(await scalar('SELECT count(*) AS n FROM build_plans')).toBe(before + 1);
    expect((await plans.getPlan(P))?.plan.descriptor).toBe('newer');
  });
  it('an automatic run stops after three tries', async () => {
    await sequelize.query('UPDATE enterprise_intakes SET client_plan_attempts = 3');
    await expect(gen.generateClientPlan(intakeId)).resolves.toBe('used_up');
  });
  it('is refused once a story is on the board', async () => {
    await sequelize.query(`INSERT INTO student_tasks (project_id, story_id) VALUES ('${P}', 'STORY-001')`);
    await expect(gen.generateClientPlan(intakeId, { auto: false })).resolves.toBe('tasks_loaded');
  });
});
