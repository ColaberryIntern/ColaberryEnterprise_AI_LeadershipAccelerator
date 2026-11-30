/**
 * Mark a moment (WL5.2) against a REAL Postgres (CI integration tier, one database per suite): a double tap
 * inside 2 seconds stores one moment, even when both taps arrive together; moments list newest first; the
 * slide comes from the deck's last broadcast when the caller does not say.
 * SKIPS without DATABASE_URL. Never point it at production: it creates and drops tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[moments.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('mark a moment against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let m: typeof import('../moments');
  const COHORT = '97777777-7777-4777-8777-777777777777';
  const DECK = '<script type="application/json" id="deckdata">[{"title":"Cold open","min":3,"say":["x"]},{"title":"The 2 AM test","min":5,"say":["y"]}]</script>';
  const session = async (): Promise<string> => ((await sequelize.query(`INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status, kit_config_json)
    VALUES (gen_random_uuid(), '${COHORT}', 4, 'Moments test', '2099-12-14', '18:30', '19:30', 'core', 'scheduled', '${JSON.stringify({ customDeck: { html: DECK } }).replace(/'/g, "''")}'::jsonb) RETURNING id`))[0] as { id: string }[])[0].id;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    m = await import('../moments');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
    // The one live table the moment reads (the deck's broadcast), exactly as ensureLiveSessionSchema makes it.
    await sequelize.query(`CREATE TABLE IF NOT EXISTS session_broadcast (session_id UUID PRIMARY KEY REFERENCES live_sessions(id), state JSONB NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ DEFAULT NOW())`);
  });
  beforeEach(async () => { await sequelize.query('TRUNCATE weekly_live_moments, session_broadcast'); });
  afterAll(async () => { await sequelize.close(); });

  it('a double tap within 2 seconds stores one moment', async () => {
    const id = await session();
    const a = await m.markMoment(id, { kind: 'quote', by: 'ali@example.com' });
    const b = await m.markMoment(id, { kind: 'quote', by: 'ali@example.com' });
    expect(a.deduped).toBe(false); expect(b).toEqual({ moment: a.moment, deduped: true });
    expect(await m.listMoments(id)).toHaveLength(1);
  });

  it('two taps that arrive together still store one moment', async () => {
    const id = await session();
    const out = await Promise.all([1, 2, 3].map(() => m.markMoment(id, { kind: 'clip', by: 'presenter window' })));
    expect(out.filter((o) => !o.deduped)).toHaveLength(1);
    expect(new Set(out.map((o) => o.moment.id)).size).toBe(1);
  });

  it('different kinds are different moments, listed newest first, with the slide title', async () => {
    const id = await session();
    await m.markMoment(id, { kind: 'quote', slideIndex: 0, by: 'a' });
    await m.markMoment(id, { kind: 'demo', slideIndex: 1, note: '  it ran first time ', by: 'a' });
    const list = await m.listMoments(id);
    expect(list.map((x) => x.kind)).toEqual(['demo', 'quote']);
    expect(list[0]).toMatchObject({ slideIndex: 1, slideTitle: 'The 2 AM test', note: 'it ran first time', by: 'a' });
  });

  it('two different typed notes inside the window are two moments; the same note twice is one', async () => {
    const id = await session();
    const a = await m.markMoment(id, { kind: 'note', note: 'Ali laughs at the bill', by: 'a' });
    const b = await m.markMoment(id, { kind: 'note', note: 'The demo ran first time', by: 'a' });
    const c = await m.markMoment(id, { kind: 'note', note: ' The demo ran first time ', by: 'a' });
    expect([a.deduped, b.deduped, c.deduped]).toEqual([false, false, true]);
    expect(c.moment.id).toBe(b.moment.id);
    expect(await m.listMoments(id)).toHaveLength(2);
  });

  it('a tap after the window is a new moment', async () => {
    const id = await session();
    const a = await m.markMoment(id, { kind: 'clip', by: 'a' });
    await sequelize.query(`UPDATE weekly_live_moments SET at = at - interval '3 seconds' WHERE id = '${a.moment.id}'`);
    const b = await m.markMoment(id, { kind: 'clip', by: 'a' });
    expect(b.deduped).toBe(false); expect(b.moment.id).not.toBe(a.moment.id);
  });

  it('without a slide index, the slide on screen comes from the deck broadcast', async () => {
    const id = await session();
    await sequelize.query(`INSERT INTO session_broadcast (session_id, state) VALUES ('${id}', '{"slide_index":1,"title":"The 2 AM test"}')`);
    expect((await m.markMoment(id, { kind: 'clip', by: 'a' })).moment).toMatchObject({ slideIndex: 1, slideTitle: 'The 2 AM test' });
  });

  it('an unknown class is a 404 and stores nothing', async () => {
    await expect(m.markMoment('00000000-0000-4000-8000-000000000000', { kind: 'clip', by: 'a' })).rejects.toMatchObject({ status: 404 });
    expect(((await sequelize.query('SELECT COUNT(*)::int AS n FROM weekly_live_moments'))[0] as { n: number }[])[0].n).toBe(0);
  });
});
