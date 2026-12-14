/**
 * Which video a planned Short went out as (WL6.3) against a REAL Postgres (CI integration tier):
 * recording an id moves the piece to posted, recording the same id twice changes nothing, recording a
 * different id reports what it replaced, a slot with no planned piece is never inserted, and the lookup
 * only ever offers Shorts. SKIPS without DATABASE_URL. Never point it at production: it creates tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[piecePosting.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('posted Shorts against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let pp: typeof import('../piecePosting');
  let st: typeof import('../contentStore');
  let build: typeof import('../contentPlan').buildContentPlan;
  const COHORT = '0c1f6a2e-9e44-4a7a-9c0b-5d7f0b0d4e03';
  const VID_A = 'dQw4w9WgXcQ';
  const VID_B = 'aaaaaaaaaaa';
  let SID = '';

  const sessionOn = async (date: string, n: number) => {
    const [rows] = await sequelize.query(
      `INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status)
       VALUES (gen_random_uuid(), '${COHORT}', ${n}, 'Class ${n}', '${date}', '18:30', '19:30', 'core', 'scheduled') RETURNING id`);
    return (rows as { id: string }[])[0].id;
  };

  const savePlanFor = async (sid: string, airDate: string) =>
    st.savePlan(build({ sessionId: sid, airDate, classTopic: 'Get your Mondays back', now: new Date(`${airDate}T23:00:00Z`) }));

  const rowOf = async (key: string, sid = SID) => {
    const rows = await sequelize.query<{ status: string; video_id: string | null; posted_at: Date | null }>(
      `SELECT status, video_id, posted_at FROM weekly_live_content_pieces WHERE session_id = '${sid}' AND piece_key = '${key}'`,
      { type: (await import('sequelize')).QueryTypes.SELECT });
    return rows[0];
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    pp = await import('../piecePosting');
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
    await sequelize.query('TRUNCATE weekly_live_content_pieces');
    await sequelize.query(`DELETE FROM live_sessions WHERE cohort_id = '${COHORT}'`);
    SID = await sessionOn('2099-12-14', 9);
    await savePlanFor(SID, '2099-12-14');
  });

  afterAll(async () => { await sequelize.close(); });

  it('records the id, moves the piece to posted, and says what it was before', async () => {
    const out = await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    expect(out).toMatchObject({ recorded: true, change: 'recorded', previousVideoId: null, previousStatus: 'planned' });
    const row = await rowOf('A');
    expect(row.video_id).toBe(VID_A);
    expect(row.status).toBe('posted');
    expect(row.posted_at).not.toBeNull();
  });

  it('recording the same id twice leaves the same row and reports unchanged', async () => {
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    const again = await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    expect(again).toMatchObject({ recorded: true, change: 'unchanged', previousVideoId: VID_A });
    expect((await rowOf('A')).video_id).toBe(VID_A);
    expect((await pp.postedPieces()).filter((p) => p.pieceKey === 'A')).toHaveLength(1);
  });

  it('a correction is allowed, and never silent: it names the id it replaced', async () => {
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    const out = await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_B });
    expect(out).toMatchObject({ recorded: true, change: 'replaced', previousVideoId: VID_A });
    expect((await rowOf('A')).video_id).toBe(VID_B);
  });

  it('a slot with no planned piece is reported, never inserted', async () => {
    await sequelize.query(`DELETE FROM weekly_live_content_pieces WHERE session_id = '${SID}' AND piece_key = 'D'`);
    const out = await pp.recordPosted({ sessionId: SID, pieceKey: 'D', videoId: VID_A });
    expect(out).toMatchObject({ recorded: false, reason: 'no_such_piece' });
    expect(await rowOf('D')).toBeUndefined();
  });

  it('refuses an id that is not a YouTube id before it touches the table', async () => {
    await expect(pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: 'https://youtu.be/dQw4w9WgXcQ' }))
      .rejects.toMatchObject({ name: 'ValidationError' });
    expect((await rowOf('A')).video_id).toBeNull();
  });

  it('reads back only what was recorded, with the role its slot carries', async () => {
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    await pp.recordPosted({ sessionId: SID, pieceKey: 'C', videoId: VID_B });
    const pieces = await pp.postedPieces();
    expect(pieces.map((p) => [p.pieceKey, p.role, p.videoId]).sort()).toEqual([
      ['A', 'viral_parody', VID_A],
      ['C', 'ai_news', VID_B],
    ]);
  });

  it('a piece with no video id is not offered, so nothing is placed on a guess', async () => {
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    expect((await pp.postedPieces()).map((p) => p.pieceKey)).toEqual(['A']);
  });

  it('never offers a piece that is not one of the four Shorts', async () => {
    // The table also holds the long video, the cards and the posts. None of those is a Short, and a
    // non-slot piece_key has no role in the mix contract, so it must not reach the lookup at all.
    await sequelize.query(
      `INSERT INTO weekly_live_content_pieces (session_id, piece_key, kind, status, plan, video_id, posted_at)
       VALUES ('${SID}', 'long_video', 'long_video', 'posted', '{}'::jsonb, '${VID_B}', NOW())`);
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A });
    const pieces = await pp.postedPieces();
    expect(pieces.map((p) => p.videoId)).toEqual([VID_A]);
    expect((await pp.storedRoleLookup())(VID_B, 'the long video')).toBeNull();
  });

  it('reads across classes, so last week\'s Shorts are still placed', async () => {
    const older = await sessionOn('2099-12-07', 8);
    await savePlanFor(older, '2099-12-07');
    await pp.recordPosted({ sessionId: older, pieceKey: 'B', videoId: VID_B, postedAt: new Date('2099-12-08T18:00:00Z') });
    await pp.recordPosted({ sessionId: SID, pieceKey: 'A', videoId: VID_A, postedAt: new Date('2099-12-15T18:00:00Z') });
    const look = await pp.storedRoleLookup();
    expect(look(VID_A, 't')).toBe('viral_parody');
    expect(look(VID_B, 't')).toBe('new_test_parody');
    // Newest first, so a limit cuts the oldest rather than an arbitrary slice.
    expect((await pp.postedPieces()).map((p) => p.videoId)).toEqual([VID_A, VID_B]);
  });

  it('the lookup knows nothing when nothing has been recorded', async () => {
    expect((await pp.storedRoleLookup())(VID_A, 't')).toBeNull();
    expect(pp.placeable(await pp.postedPieces())).toBe(0);
  });
});
