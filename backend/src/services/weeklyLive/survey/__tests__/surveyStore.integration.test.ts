/**
 * Class survey store (WL5.6) against a REAL Postgres (CI integration tier): one answer per guest per
 * question, editing replaces it (the chart grows and shrinks), a change is counted only when the grouping
 * key changes, the open clock is set once, and reads carry no guest id.
 * SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[surveyStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('survey store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let st: typeof import('../surveyStore');
  let rules: typeof import('../surveyRules');
  const COHORT = '1d2f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e02';
  const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  let SID = '';

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    st = await import('../surveyStore');
    rules = await import('../surveyRules');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
  });
  beforeEach(async () => {
    await sequelize.query('TRUNCATE weekly_live_survey_answers, weekly_live_surveys');
    await sequelize.query(`DELETE FROM live_sessions WHERE cohort_id = '${COHORT}'`);
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status)
       VALUES (gen_random_uuid(), '${COHORT}', 1, 'Survey class', '2099-12-07', '18:30', '19:30', 'core', 'scheduled') RETURNING id`);
    SID = (rows as { id: string }[])[0].id;
  });
  afterAll(async () => { await sequelize.close(); });

  const words = async () => rules.groupAnswers(await st.listAnswers(SID, 'eats-your-week'));

  it('50 guests answer, then 10 change: one row each, the chart moves both ways', async () => {
    for (let n = 0; n < 50; n++) await st.upsertAnswer(SID, 'eats-your-week', G(n), n < 30 ? 'Email' : 'Reports', n < 30 ? 'email' : 'reports');
    expect((await words()).map((w) => [w.text, w.count])).toEqual([['email', 30], ['reports', 20]]);
    for (let n = 0; n < 10; n++) await st.upsertAnswer(SID, 'eats-your-week', G(n), 'Reports!', 'reports');
    expect((await words()).map((w) => [w.text, w.count])).toEqual([['reports', 30], ['email', 20]]);
    const rows = await st.listAnswers(SID, 'eats-your-week');
    expect(rows).toHaveLength(50);
    expect(rules.surveyKpis(rows, 50, null, new Date()).changed).toBe(10);
    expect(Object.keys(rows[0]).sort()).toEqual(['changes', 'first_at', 'norm', 'updated_at']);
  });

  it('the same answer twice (or a new casing) is not a change', async () => {
    await st.upsertAnswer(SID, 'eats-your-week', G(1), 'Email', 'email');
    await st.upsertAnswer(SID, 'eats-your-week', G(1), 'Email', 'email');
    await st.upsertAnswer(SID, 'eats-your-week', G(1), 'EMAIL', 'email');
    const [r] = await st.listAnswers(SID, 'eats-your-week');
    expect(r.changes).toBe(0);
    expect(await st.myAnswer(SID, 'eats-your-week', G(1))).toBe('EMAIL');
    expect(await st.myAnswer(SID, 'eats-your-week', G(2))).toBeNull();
  });

  it('the open clock and question are set once; later broadcasts change nothing', async () => {
    await st.markOpened(SID, 'eats-your-week', 'What eats your week?', 'Pick one.');
    const first = await st.getSurvey(SID, 'eats-your-week');
    await new Promise((r) => setTimeout(r, 20));
    await st.markOpened(SID, 'eats-your-week', 'Changed?', 'Changed.');
    expect(await st.getSurvey(SID, 'eats-your-week')).toEqual(first);
    expect(first).toMatchObject({ question: 'What eats your week?', ask: 'Pick one.' });
    expect(await st.getSurvey(SID, 'another-key')).toBeNull();
  });

  it('answers are per question and per class', async () => {
    await st.upsertAnswer(SID, 'eats-your-week', G(1), 'Email', 'email');
    await st.upsertAnswer(SID, 'second-question', G(1), 'Meetings', 'meetings');
    expect(await st.listAnswers(SID, 'eats-your-week')).toHaveLength(1);
    expect(await st.listAnswers(SID, 'second-question')).toHaveLength(1);
  });
});
