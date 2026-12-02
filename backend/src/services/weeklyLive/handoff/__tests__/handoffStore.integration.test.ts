/**
 * Handoff store (WL9.4) against a REAL Postgres (CI integration tier): only Weekly Live classes are
 * candidates, two racing claims give exactly one winner, a sent row is never touched again, retries
 * stop at the attempt cap, and a run that died mid-post is failed, never reopened.
 * SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[handoffStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('handoff store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let st: typeof import('../handoffStore');
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e01';
  const TODAY = '2099-12-02';
  const session = async (n: number, date: string, weekly: boolean) => {
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status)
       VALUES (gen_random_uuid(), '${COHORT}', ${n}, 'Class ${n}', '${date}', '18:30', '19:30', 'core', 'scheduled') RETURNING id`);
    const id = (rows as { id: string }[])[0].id;
    if (weekly) await sequelize.query(`INSERT INTO weekly_live_session_weeks (session_id, week, source) VALUES ('${id}', 2, 'studio')`);
    return id;
  };
  const row = async (id: string) => (await st.getHandoff(id))!;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    st = await import('../handoffStore');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
    await schema.ensureWeeklyLiveSchema(); // a second boot creates nothing and fails on nothing
  });
  beforeEach(async () => {
    await sequelize.query('TRUNCATE weekly_live_handoffs, weekly_live_session_weeks CASCADE');
    await sequelize.query(`DELETE FROM live_sessions WHERE cohort_id = '${COHORT}'`);
  });
  afterAll(async () => { await sequelize.close(); });

  it('candidates: Weekly Live classes from the last 3 days only, and not once sent', async () => {
    const weekly = await session(1, '2099-12-01', true);
    await session(2, '2099-12-01', false); // not Weekly Live
    await session(3, '2099-11-20', true); // too old
    expect((await st.candidates(TODAY)).map((c) => c.id)).toEqual([weekly]);
    await st.ensureRow(weekly); await st.claim(weekly, 'u1'); await st.markSent(weekly, 9, 'attached');
    expect(await st.candidates(TODAY)).toEqual([]);
  });

  it('two racing claims: exactly one wins', async () => {
    const id = await session(4, '2099-12-01', true);
    await st.ensureRow(id); await st.ensureRow(id);
    const wins = await Promise.all([st.claim(id, 'u1'), st.claim(id, 'u1'), st.claim(id, 'u1')]);
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(await row(id)).toMatchObject({ status: 'posting', attempts: 1, recording_uuid: 'u1' });
  });

  it('a sent row is never changed again', async () => {
    const id = await session(5, '2099-12-01', true);
    await st.ensureRow(id); await st.claim(id, 'u1'); await st.setTodo(id, 777); await st.markSent(id, 999, 'link');
    await st.markFailed(id, 'late error'); await st.markRetry(id, 'late error');
    expect(await st.claim(id, 'u1')).toBe(false);
    expect(await row(id)).toMatchObject({ status: 'sent', todo_id: '777', comment_id: '999', video_mode: 'link', last_error: null });
  });

  it('retries stop at 3 attempts; waiting notes spend none', async () => {
    const id = await session(6, '2099-12-01', true);
    await st.ensureRow(id); await st.noteWaiting(id, 'Waiting for the Zoom recording.');
    expect(await row(id)).toMatchObject({ status: 'waiting', attempts: 0, last_error: 'Waiting for the Zoom recording.' });
    for (let i = 1; i <= 3; i++) { expect(await st.claim(id, 'u1')).toBe(true); await st.markRetry(id, `try ${i}`); }
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 3, last_error: 'try 3' });
    expect(await st.claim(id, 'u1')).toBe(false);
  });

  it('a claim left posting for 45 minutes is failed, never reopened', async () => {
    const id = await session(7, '2099-12-01', true);
    await st.ensureRow(id); await st.claim(id, 'u1');
    expect(await st.failStaleClaims()).toBe(0);
    await sequelize.query(`UPDATE weekly_live_handoffs SET updated_at = NOW() - INTERVAL '46 minutes' WHERE session_id = '${id}'`);
    expect(await st.failStaleClaims()).toBe(1);
    expect(await row(id)).toMatchObject({ status: 'failed' });
    expect((await row(id)).last_error).toContain('Check the to-do');
  });
});
