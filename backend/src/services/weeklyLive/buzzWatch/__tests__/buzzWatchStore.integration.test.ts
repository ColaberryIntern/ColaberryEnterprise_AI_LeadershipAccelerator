/**
 * Buzz watch store (WL9.2) against a REAL Postgres (CI integration tier): adding the same Short twice
 * makes one row, the cap holds even when adds race, a night's result is stored once, and the drop email
 * is claimed once per day. SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[buzzWatchStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('buzz watch store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let st: typeof import('../buzzWatchStore');
  const TODAY = '2026-12-03';
  const R = (pass: boolean) => ({ pass, topic: { pass: true, days: 3, checked: 1, meeting: 3, proof: [] }, likeOurs: { pass, days: 14, checked: 1, meeting: pass ? 3 : 1, proof: [] }, reason: 'r', humanCheck: 'h', topicName: 't', checkedAt: '', searches: 2 });
  const add = (topic: string, post_on = '2026-12-04', slot: 'A' | 'B' = 'B') => st.addWatch({ slot, topic, names: ['n'], queries: ['q'], post_on, created_by: 'a@example.com' }, TODAY);

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    st = await import('../buzzWatchStore');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
    await schema.ensureWeeklyLiveSchema(); // a second boot creates nothing and fails on nothing
  });
  beforeEach(async () => { await sequelize.query('TRUNCATE weekly_live_buzz_watches'); });
  afterAll(async () => { await sequelize.close(); });

  it('adding the same Short twice makes one row and returns it', async () => {
    const a = await add('avengers doomsday'); const b = await add('avengers doomsday');
    expect(a.created).toBe(true); expect(b.created).toBe(false); expect(b.watch.id).toBe(a.watch.id);
    expect(a.watch).toMatchObject({ slot: 'B', topic: 'avengers doomsday', names: ['n'], queries: ['q'], post_on: '2026-12-04', last_pass: null });
  });

  it('holds the 10-watch cap even when 12 adds race; posted Shorts do not count', async () => {
    await add('old one', '2026-12-01');
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => add(`topic ${i}`)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason.name === 'WatchLimitError')).toBe(true);
    expect(await st.listWatches(TODAY)).toHaveLength(10);
  });

  it('stores a night once, then the watch is no longer due that night; past post dates are never due', async () => {
    const { watch } = await add('gta 6'); await add('posted', '2026-12-02');
    expect((await st.dueWatches(TODAY)).map((w) => w.topic)).toEqual(['gta 6']);
    expect(await st.saveResult(watch.id, TODAY, R(true))).toBe(true);
    expect(await st.saveResult(watch.id, TODAY, R(false))).toBe(false);
    const [w] = await st.listWatches(TODAY);
    expect(w).toMatchObject({ last_checked_on: TODAY, last_pass: true });
    expect(await st.dueWatches(TODAY)).toEqual([]);
    expect((await st.dueWatches('2026-12-04')).map((x) => x.topic)).toEqual(['gta 6']);
  });

  it('the drop email is claimed once per day, and a released claim can be taken again', async () => {
    const { watch } = await add('inboxday');
    const claims = await Promise.all([st.claimAlert(watch.id, TODAY), st.claimAlert(watch.id, TODAY)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    await st.releaseAlert(watch.id, TODAY);
    expect(await st.claimAlert(watch.id, TODAY)).toBe(true);
    expect(await st.claimAlert(watch.id, '2026-12-04')).toBe(true);
  });

  it('remove deletes once', async () => {
    const { watch } = await add('x topic');
    expect(await st.removeWatch(watch.id)).toBe(true); expect(await st.removeWatch(watch.id)).toBe(false);
  });
});
