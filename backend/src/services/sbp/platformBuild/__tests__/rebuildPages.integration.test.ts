/**
 * "Rebuild the pages" on real Postgres: the one-live-run index is unchanged, so what frees it, what it still refuses and
 * what counts as a failure can only be proved there. Only the call to GitHub is a fake. With no DATABASE_URL it SKIPS.
 */
const mockDispatch = jest.fn();
jest.mock('../dispatch', () => ({ dispatchRun: (...a: any[]) => mockDispatch(...a) }));

export {}; // a module of its own, so its names do not collide with the other suites
const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[rebuildPages.integration] SKIPPED: no DATABASE_URL. It is NOT evidence about rebuilding unless it ran.');
}
jest.setTimeout(120_000);

describeIfDb('rebuilding hosted pages (real rows)', () => {
  let sequelize: import('sequelize').Sequelize;
  let q: typeof import('../queue');
  let env: any;
  const P = '71111111-1111-4111-8111-111111111111';
  const input = (planVersion: number) => ({ projectId: P, enrollmentId: null, planVersion, planSha256: 's', correlationId: null, setupMode: 'platform' as const });
  const runs = async () => ((await sequelize.query('SELECT status, error_class, plan_version FROM platform_build_runs ORDER BY created_at'))[0]) as any[];
  const upload = () => sequelize.query(`UPDATE platform_build_runs SET status = 'uploaded' WHERE status <> 'failed'`);

  beforeAll(async () => {
    for (const m of ['log', 'error'] as const) jest.spyOn(console, m).mockImplementation(() => undefined);
    ({ sequelize } = await import('../../../../config/database'));
    ({ env } = await import('../../../../config/env'));
    q = await import('../queue');
    const { ensurePlatformBuildSchema } = await import('../../../../db/ensurePlatformBuildSchema');
    await ensurePlatformBuildSchema();
  });
  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });
  beforeEach(async () => {
    env.sbpPlatformBuild = 'on';
    env.platformBuildDailyMax = 50;
    mockDispatch.mockReset().mockResolvedValue({ ok: true, attempts: 1 });
    await sequelize.query('TRUNCATE platform_build_runs');
  });

  it('a project that never had a run can be built', async () => {
    await expect(q.rebuildPlatformPages(input(1))).resolves.toBe('dispatched');
    expect(await runs()).toMatchObject([{ status: 'dispatched', plan_version: 1 }]);
  });
  it('two clicks at once queue one run', async () => {
    await q.queuePlatformBuild(input(1));
    await upload();
    const out = await Promise.all([q.rebuildPlatformPages(input(2)), q.rebuildPlatformPages(input(2))]);
    expect(out.sort()).toEqual(['dispatched', 'in_flight']);
    expect(await runs()).toMatchObject([{ status: 'failed', error_class: 'SupersededByRebuild' }, { status: 'dispatched', plan_version: 2 }]);
  });
  it('a run in flight is never replaced', async () => {
    await q.queuePlatformBuild(input(1));
    await expect(q.rebuildPlatformPages(input(2))).resolves.toBe('in_flight');
    expect(await runs()).toMatchObject([{ status: 'dispatched', plan_version: 1 }]);
  });
  it('a run that died without a word is taken over by the button, and not a minute early', async () => {
    await q.queuePlatformBuild(input(1));
    const age = (minutes: number) => sequelize.query(`UPDATE platform_build_runs SET created_at = now() - interval '${minutes} minutes'`);
    await age(119);
    await expect(q.rebuildPlatformPages(input(2))).resolves.toBe('in_flight');
    await age(121);
    await expect(q.rebuildPlatformPages(input(2))).resolves.toBe('dispatched');
    expect(await runs()).toMatchObject([{ status: 'failed', error_class: 'StaleRun' }, { status: 'dispatched', plan_version: 2 }]);
  });
  it('an ordinary publish of a built project still queues nothing', async () => {
    await q.queuePlatformBuild(input(1));
    await upload();
    await expect(q.queuePlatformBuild(input(2))).resolves.toBe('already_built_or_running');
    expect(await runs()).toHaveLength(1);
  });
  it('a rebuild refused by the daily limit changes nothing', async () => {
    await q.queuePlatformBuild(input(1));
    await upload();
    env.platformBuildDailyMax = 1;
    await expect(q.rebuildPlatformPages(input(2))).resolves.toBe('daily_cap');
    expect(await runs()).toMatchObject([{ status: 'uploaded', error_class: null }]);
  });
  it('replaced runs are not failures; real failures still stop the button', async () => {
    await q.queuePlatformBuild(input(1));
    for (const v of [2, 3, 4, 5]) { await upload(); await expect(q.rebuildPlatformPages(input(v))).resolves.toBe('dispatched'); }
    await sequelize.query(`UPDATE platform_build_runs SET status = 'failed', error_class = 'AgentTimeout' WHERE plan_version >= 3`);
    await expect(q.rebuildPlatformPages(input(6))).resolves.toBe('attempts_exhausted');
  });
  it('after a failed rebuild an ordinary publish queues nothing, and the button works again', async () => {
    await q.queuePlatformBuild(input(1));
    await upload();
    mockDispatch.mockResolvedValueOnce({ ok: false, status: 500, attempts: 3, errorClass: 'UpstreamUnavailable' });
    await expect(q.rebuildPlatformPages(input(2))).resolves.toBe('dispatch_failed');
    await expect(q.queuePlatformBuild(input(3))).resolves.toBe('already_built_or_running');
    expect(await runs()).toHaveLength(2);
    await expect(q.rebuildPlatformPages(input(3))).resolves.toBe('dispatched');
  });
});
