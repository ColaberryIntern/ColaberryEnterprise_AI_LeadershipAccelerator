/**
 * The client-build lookup against real Postgres rows: who counts as a client, whether stories are on the board, which
 * plan is live, and that `client_build` survives a partial save. CI's integration tier gives this suite its own
 * database; with no DATABASE_URL it SKIPS and says so. Never point it at production: it creates tables.
 */
export {}; // a module of its own, so its names do not collide with the other suites
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[clientBuildGate.integration] SKIPPED: no DATABASE_URL. It is NOT evidence about the client gate unless it ran.');
}
jest.setTimeout(120_000);

const P = (n: number) => `51111111-1111-4111-8111-00000000000${n}`;
const E = '52222222-2222-4222-8222-222222222222';
const U = '53333333-3333-4333-8333-333333333333';

describeIfDb('the client-build lookup (real rows)', () => {
  let sequelize: import('sequelize').Sequelize;
  let gate: typeof import('../clientBuildGate');
  let store: typeof import('../planStore');
  const run = (sql: string) => sequelize.query(sql);

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    gate = await import('../clientBuildGate');
    store = await import('../planStore');
    await run('CREATE TABLE projects (id UUID PRIMARY KEY)');
    await run('CREATE TABLE enrollments (id UUID PRIMARY KEY)');
    await run('CREATE TABLE student_tasks (id SERIAL PRIMARY KEY, project_id UUID, story_id TEXT)');
    await run('CREATE TABLE project_understandings (id UUID PRIMARY KEY, build_handoff JSONB)');
    await run('CREATE TABLE enterprise_intakes (id SERIAL PRIMARY KEY, understanding_id UUID)');
    await run(`INSERT INTO enrollments VALUES ('${E}')`);
    for (const n of [1, 2, 3, 4]) await run(`INSERT INTO projects VALUES ('${P(n)}')`);
    const { ensureSbpSchema } = await import('../../../db/ensureSbpSchema');
    await ensureSbpSchema();
    await ensureSbpSchema(); // boots twice in production; the new column must not mind
  });
  afterAll(async () => { await sequelize.close(); });

  const intake = (n: number, over: object = {}) =>
    store.saveIntake({ project_id: P(n), enrollment_id: E, idea: 'a tool', status: 'published', setup_mode: 'platform', ...over } as any);
  const ask = (n: number, expectedSha = 'x', hasApproval = false) => gate.clientPublishDecision(P(n), { expectedSha, hasApproval });

  it('a marked build is a client; a platform build without the mark is not', async () => {
    await intake(1, { client_build: true });
    await intake(2);
    await expect(ask(1)).resolves.toMatchObject({ client: true, reason: 'first_publish_for_the_demo', loadTasks: false });
    await expect(ask(2)).resolves.toMatchObject({ client: false, loadTasks: true });
  });
  it('a later save that leaves the mark out does not clear it', async () => {
    await intake(1, { status: 'drafted' });
    expect((await store.getIntake(P(1)))?.client_build).toBe(true);
  });
  it('an older row is found through its Enterprise intake, and only when an intake points at it', async () => {
    await intake(3);
    await run(`INSERT INTO project_understandings VALUES ('${U}', '{"project_id": "${P(3)}"}')`);
    await expect(ask(3)).resolves.toMatchObject({ client: false });
    await run(`INSERT INTO enterprise_intakes (understanding_id) VALUES ('${U}')`);
    await expect(ask(3)).resolves.toMatchObject({ client: true });
  });
  it('a client loaded before this process keeps the page they have, until their plan is approved here', async () => {
    await expect(gate.datesComeFromBoard(P(3))).resolves.toBe(true); // no tasks yet: no class dates either
    await run(`INSERT INTO student_tasks (project_id, story_id) VALUES ('${P(3)}', 'STORY-001')`);
    await expect(gate.datesComeFromBoard(P(3))).resolves.toBe(false);
    await expect(gate.isClientBuild(P(3))).resolves.toBe(true);
    await gate.markClientBuild(P(3));
    await expect(gate.datesComeFromBoard(P(3))).resolves.toBe(true);
    await expect(gate.datesComeFromBoard(P(2))).resolves.toBe(false);
  });
  it('a project with no intake row at all is not a client', async () => {
    await expect(ask(4)).resolves.toMatchObject({ client: false });
  });
  it('reads the live plan and the board: a held draft is not live, and setup or prep rows are not stories', async () => {
    const plan = (d: string) => ({ project_name: 'P', descriptor: d, requirements: [], releases: [], stories: [] }) as any;
    const gateOk = { ok: true, violations: [] } as any;
    const live = await store.savePlanDraft(P(1), plan('live'), { gate: gateOk });
    await store.publishPlan(P(1), live.version, live.plan_sha256);
    const held = await store.savePlanDraft(P(1), plan('held'), { gate: gateOk });
    await run(`INSERT INTO student_tasks (project_id, story_id) VALUES ('${P(1)}','STORY-000'),('${P(1)}','STORY-950'),('${P(1)}','PREP-1')`);
    await expect(gate.clientBuildFacts(P(1))).resolves.toEqual({ isClient: true, marked: true, hasStoryTasks: false, publishedSha: live.plan_sha256 });
    await expect(ask(1, held.plan_sha256)).resolves.toMatchObject({ action: 'refuse', errorClass: 'ClientPlanNotApproved' });
    await run(`INSERT INTO student_tasks (project_id, story_id) VALUES ('${P(1)}','STORY-001')`);
    await expect(ask(1, live.plan_sha256)).resolves.toMatchObject({ target: 'published', loadTasks: true });
  });
});
