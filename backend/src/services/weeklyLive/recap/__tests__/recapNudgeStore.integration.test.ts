/**
 * Recap nudge store (WL1.4) against a REAL Postgres (CI integration tier). The claim is the whole
 * safety property of this feature, and it is a primary key, so it can only be proved here: a second
 * claim on the same day must take nothing, and a release must only ever remove today's rows.
 * SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[recapNudgeStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('recap nudge store against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let st: typeof import('../recapNudgeStore');
  let QueryTypes: typeof import('sequelize').QueryTypes;
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e03';
  const TODAY = '2099-12-15';
  let SID = '';

  const session = async (date: string) => {
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status)
       VALUES (gen_random_uuid(), '${COHORT}', 9, 'Class 9', '${date}', '18:30', '19:30', 'core', 'scheduled') RETURNING id`);
    return (rows as { id: string }[])[0].id;
  };

  const guest = async (sid: string, n: number, awaiting = false) => {
    await sequelize.query(
      `INSERT INTO session_guests (session_id, name, email, email_lower, awaiting_class)
       VALUES ('${sid}', 'Guest ${n}', 'g${n}@example.com', 'g${n}@example.com', ${awaiting})`);
  };

  const nudgeRows = async (sid: string) => sequelize.query<{ nudge_date: string }>(
    `SELECT to_char(nudge_date, 'YYYY-MM-DD') AS nudge_date FROM weekly_live_recap_nudges
      WHERE session_id = '${sid}' ORDER BY nudge_date`, { type: QueryTypes.SELECT });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    ({ QueryTypes } = await import('sequelize'));
    st = await import('../recapNudgeStore');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const recapSchema = await import('../../../../db/ensureWeeklyLiveRecapSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await LiveSession.sync();
    // Same shape as ensureLiveSessionSchema's, minus the enrollments foreign key, so this suite does
    // not drag in the whole enrollment tree just to count who scanned in.
    await sequelize.query(`CREATE TABLE IF NOT EXISTS session_guests (
       id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
       session_id UUID NOT NULL REFERENCES live_sessions(id),
       name VARCHAR(100) NOT NULL,
       email VARCHAR(254) NOT NULL,
       email_lower VARCHAR(254) NOT NULL,
       enrollment_id UUID,
       awaiting_class BOOLEAN NOT NULL DEFAULT FALSE,
       created_at TIMESTAMPTZ DEFAULT NOW(),
       updated_at TIMESTAMPTZ DEFAULT NOW())`);
    await sequelize.query('ALTER TABLE session_guests ADD COLUMN IF NOT EXISTS awaiting_class BOOLEAN NOT NULL DEFAULT FALSE');
    await recapSchema.ensureWeeklyLiveRecapSchema();
  });

  beforeEach(async () => {
    // Children first: every one of these points at live_sessions.
    await sequelize.query(`DELETE FROM weekly_live_recap_nudges WHERE session_id IN (SELECT id FROM live_sessions WHERE cohort_id = '${COHORT}')`);
    await sequelize.query(`DELETE FROM weekly_live_recap_sends WHERE session_id IN (SELECT id FROM live_sessions WHERE cohort_id = '${COHORT}')`);
    await sequelize.query(`DELETE FROM weekly_live_recaps WHERE session_id IN (SELECT id FROM live_sessions WHERE cohort_id = '${COHORT}')`);
    await sequelize.query(`DELETE FROM session_guests WHERE session_id IN (SELECT id FROM live_sessions WHERE cohort_id = '${COHORT}')`);
    await sequelize.query(`DELETE FROM live_sessions WHERE cohort_id = '${COHORT}'`);
    SID = await session('2099-12-14');
  });

  afterAll(async () => { await sequelize.close(); });

  it('reports a class with guests and no recap at all', async () => {
    await guest(SID, 1);
    await guest(SID, 2);
    const rows = await st.unsentClasses(TODAY);
    const mine = rows.find((r) => r.sessionId === SID);
    expect(mine).toMatchObject({ date: '2099-12-14', attendees: 2, drafted: false, nudges: 0, lastNudgedOn: null });
  });

  it('counts only people who scanned in, not those who signed up early', async () => {
    await guest(SID, 1);
    await guest(SID, 2, true);
    const mine = (await st.unsentClasses(TODAY)).find((r) => r.sessionId === SID);
    expect(mine?.attendees).toBe(1);
  });

  it('marks a class whose recap is written but unsent as drafted', async () => {
    await guest(SID, 1);
    await sequelize.query(`INSERT INTO weekly_live_recaps (session_id) VALUES ('${SID}')`);
    const mine = (await st.unsentClasses(TODAY)).find((r) => r.sessionId === SID);
    expect(mine).toMatchObject({ drafted: true });
  });

  it('drops a class once one recap email has actually been delivered', async () => {
    await guest(SID, 1);
    await sequelize.query(
      `INSERT INTO weekly_live_recap_sends (session_id, email_lower, status) VALUES ('${SID}', 'g1@example.com', 'sent')`);
    expect((await st.unsentClasses(TODAY)).find((r) => r.sessionId === SID)).toBeUndefined();
  });

  it('keeps chasing a class whose send queued or failed but never landed', async () => {
    await guest(SID, 1);
    await sequelize.query(
      `INSERT INTO weekly_live_recap_sends (session_id, email_lower, status) VALUES ('${SID}', 'a@example.com', 'failed')`);
    await sequelize.query(
      `INSERT INTO weekly_live_recap_sends (session_id, email_lower, status) VALUES ('${SID}', 'b@example.com', 'queued')`);
    expect((await st.unsentClasses(TODAY)).find((r) => r.sessionId === SID)).toBeDefined();
  });

  it('leaves out a class older than the chase window and one that has not happened yet', async () => {
    const old = await session('2099-11-01');
    const future = await session('2099-12-20');
    await guest(old, 3);
    await guest(future, 4);
    const ids = (await st.unsentClasses(TODAY)).map((r) => r.sessionId);
    expect(ids).not.toContain(old);
    expect(ids).not.toContain(future);
  });

  it('leaves out the day of the class itself, so nothing is chased before it is a day old', async () => {
    const todaysClass = await session(TODAY);
    await guest(todaysClass, 5);
    expect((await st.unsentClasses(TODAY)).map((r) => r.sessionId)).not.toContain(todaysClass);
  });

  it('claims each class once and takes nothing on a second run the same day', async () => {
    const first = await st.claimNudges([SID], TODAY);
    expect(first).toEqual([SID]);
    const second = await st.claimNudges([SID], TODAY);
    expect(second).toEqual([]);
    expect(await nudgeRows(SID)).toHaveLength(1);
  });

  it('claims the next day separately, so the chase can continue', async () => {
    await st.claimNudges([SID], TODAY);
    expect(await st.claimNudges([SID], '2099-12-17')).toEqual([SID]);
    expect((await nudgeRows(SID)).map((r) => r.nudge_date)).toEqual(['2099-12-15', '2099-12-17']);
  });

  it('claims the classes not yet taken when only some of them are', async () => {
    const other = await session('2099-12-13');
    await st.claimNudges([SID], TODAY);
    expect(await st.claimNudges([SID, other], TODAY)).toEqual([other]);
  });

  it('counts the history back into the rules, so the chase cap can bind', async () => {
    await guest(SID, 1);
    await st.claimNudges([SID], '2099-12-12');
    await st.claimNudges([SID], TODAY);
    const mine = (await st.unsentClasses(TODAY)).find((r) => r.sessionId === SID);
    expect(mine).toMatchObject({ nudges: 2, lastNudgedOn: TODAY });
  });

  it('releases only today\'s claim, leaving the earlier history intact', async () => {
    await st.claimNudges([SID], '2099-12-12');
    await st.claimNudges([SID], TODAY);
    await st.releaseNudges([SID], TODAY);
    expect((await nudgeRows(SID)).map((r) => r.nudge_date)).toEqual(['2099-12-12']);
  });

  it('lets the same day be claimed again after a release, which is how a failed email retries', async () => {
    await st.claimNudges([SID], TODAY);
    await st.releaseNudges([SID], TODAY);
    expect(await st.claimNudges([SID], TODAY)).toEqual([SID]);
  });

  it('does nothing, and throws nothing, when asked to claim or release an empty list', async () => {
    expect(await st.claimNudges([], TODAY)).toEqual([]);
    await expect(st.releaseNudges([], TODAY)).resolves.toBeUndefined();
  });
});
