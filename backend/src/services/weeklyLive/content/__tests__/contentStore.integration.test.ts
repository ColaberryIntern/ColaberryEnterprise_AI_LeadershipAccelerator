/**
 * Content plan store (WL6.1) against a REAL Postgres (CI integration tier): saving the same plan twice
 * leaves four rows and not eight, a re-save rewrites a piece that is still planned, and a piece that has
 * moved on (assigned, uploaded, posted) is left exactly as it was and reported back as skipped.
 * SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[contentStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('content plan store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let st: typeof import('../contentStore');
  let build: typeof import('../contentPlan').buildContentPlan;
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e02';
  let SID = '';

  const session = async () => {
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status)
       VALUES (gen_random_uuid(), '${COHORT}', 9, 'Class 9', '2099-12-14', '18:30', '19:30', 'core', 'scheduled') RETURNING id`);
    return (rows as { id: string }[])[0].id;
  };

  const plan = (over: Partial<import('../contentPlan').ContentPlan> = {}) => ({
    ...build({ sessionId: SID, airDate: '2099-12-14', classTopic: 'Get your Mondays back', now: new Date('2099-12-14T23:00:00Z') }),
    ...over,
  });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    st = await import('../contentStore');
    ({ buildContentPlan: build } = await import('../contentPlan'));
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
  });

  beforeEach(async () => {
    // Pieces first: they reference live_sessions, so the sessions cannot go while rows point at them.
    await sequelize.query('TRUNCATE weekly_live_content_pieces');
    await sequelize.query(`DELETE FROM live_sessions WHERE cohort_id = '${COHORT}'`);
    SID = await session();
  });

  afterAll(async () => { await sequelize.close(); });

  const statusOf = async (key: string) => {
    const rows = await sequelize.query<{ status: string }>(
      `SELECT status FROM weekly_live_content_pieces WHERE session_id = '${SID}' AND piece_key = '${key}'`,
      { type: (await import('sequelize')).QueryTypes.SELECT });
    return rows[0]?.status ?? null;
  };

  it('writes one row per Short, keyed by slot, into the table that had no writer', async () => {
    const result = await st.savePlan(plan());
    expect(result.saved).toEqual(['A', 'B', 'C', 'D']);
    expect(result.skipped).toEqual([]);

    const stored = await st.loadPlan(SID);
    expect(stored.map((p) => p.pieceKey)).toEqual(['A', 'B', 'C', 'D']);
    expect(stored.map((p) => p.kind)).toEqual(['viral_parody', 'new_test_parody', 'ai_news', 'class_topic']);
    expect(stored.every((p) => p.status === 'planned')).toBe(true);
    expect(stored[3].plan.usesClassTopic).toBe(true);
    expect(stored[3].plan.title).toBe('Get your Mondays back');
  });

  it('saving the same plan twice leaves four rows, not eight', async () => {
    await st.savePlan(plan());
    await st.savePlan(plan());
    expect(await st.loadPlan(SID)).toHaveLength(4);
  });

  it('a re-save rewrites a piece that is still planned', async () => {
    await st.savePlan(plan());
    const edited = plan();
    edited.shorts[3].title = 'A better title';
    await st.savePlan(edited);
    const stored = await st.loadPlan(SID);
    expect(stored[3].plan.title).toBe('A better title');
  });

  it('never resets a piece that has moved on, and reports it as skipped', async () => {
    await st.savePlan(plan());
    await sequelize.query(`UPDATE weekly_live_content_pieces SET status = 'posted', plan = '{"slot":"A","title":"what Piyush actually posted"}'::jsonb
                           WHERE session_id = '${SID}' AND piece_key = 'A'`);
    await sequelize.query(`UPDATE weekly_live_content_pieces SET status = 'uploaded' WHERE session_id = '${SID}' AND piece_key = 'B'`);

    const again = plan();
    again.shorts[0].title = 'a regenerated title';
    const result = await st.savePlan(again);

    expect(result.saved).toEqual(['C', 'D']);
    expect(result.skipped).toEqual([{ pieceKey: 'A', status: 'posted' }, { pieceKey: 'B', status: 'uploaded' }]);
    expect(await statusOf('A')).toBe('posted');
    const stored = await st.loadPlan(SID);
    expect(stored[0].plan.title).toBe('what Piyush actually posted');
  });

  it('keeps two classes apart, because the key is the session and the slot together', async () => {
    const other = await session();
    await st.savePlan(plan());
    await st.savePlan({ ...plan(), sessionId: other });
    expect(await st.loadPlan(SID)).toHaveLength(4);
    expect(await st.loadPlan(other)).toHaveLength(4);
  });

  it('reads back nothing for a class with no plan, rather than throwing', async () => {
    expect(await st.loadPlan(await session())).toEqual([]);
  });

  it('saves all four or none when a piece fails, so a class never holds half a plan', async () => {
    const broken = plan();
    // A slot the CHECK constraint on kind length will take, but whose plan is not serialisable.
    (broken.shorts[2] as unknown as { plan: unknown }).plan = undefined;
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    (broken.shorts[2] as unknown as Record<string, unknown>).circular = circular;

    await expect(st.savePlan(broken)).rejects.toThrow();
    expect(await st.loadPlan(SID)).toEqual([]);
  });
});
