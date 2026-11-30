/**
 * The class workspace (WL4.3) against a REAL Postgres (CI integration tier, one database per suite): the
 * one read joins the session, cohort, plan, topic, brief and checks; the proof mark is an idempotent upsert.
 * SKIPS without DATABASE_URL. Never point it at production: it creates and drops tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[workspaceService.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('the class workspace against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let svc: typeof import('../workspaceService');
  const COHORT = '96666666-6666-4666-8666-666666666666';
  const one = async <T>(sql: string): Promise<T> => ((await sequelize.query(sql))[0] as T[])[0];
  const session = async (kit: object | null) => (await one<{ id: string }>(`INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status, meeting_link, zoom_meeting_id, kit_config_json)
    VALUES (gen_random_uuid(), '${COHORT}', 3, 'Stop Doing It Nightly (Week 8 · Claude Code Workflows)', '2099-12-07', '18:30', '19:30', 'core', 'scheduled', 'https://colaberry.zoom.us/j/8563379136', '8563379136', ${kit ? `'${JSON.stringify(kit).replace(/'/g, "''")}'::jsonb` : 'NULL'}) RETURNING id`)).id;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    svc = await import('../workspaceService');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const schema = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await LiveSession.sync();
    await schema.ensureWeeklyLiveSchema();
  });
  beforeEach(async () => { await sequelize.query('TRUNCATE weekly_live_plans, weekly_live_session_checks CASCADE'); await sequelize.query('DELETE FROM live_sessions'); });
  afterAll(async () => { await sequelize.close(); });

  it('a bare session: cohort named, no plan, deck missing, brief not expected', async () => {
    const id = await session(null);
    const w = await svc.getWorkspace(id);
    expect(w.session).toMatchObject({ id, cohortName: 'Cohort - December 2099', sessionNumber: 3, date: '2099-12-07', start: '18:30' });
    expect(w.plan).toBeNull(); expect(w.deck).toEqual({ saved: false, studio: false, slides: [] });
    expect(Object.fromEntries(w.checklist.map((c) => [c.key, c.state]))).toEqual({ session: 'done', zoom: 'done', deck: 'todo', brief: 'manual', proof: 'todo' });
  });

  it('a Studio-planned session shows its topic, its deck slides and its sent brief', async () => {
    const deck = '<meta name="generator" content="weekly-live-studio"><script type="application/json" id="deckdata">[{"title":"Hi","min":60,"say":["x"],"follow":{"heading":"h"},"prompt":null,"reveal":""}]</script>';
    const id = await session({ customDeck: { html: deck, guideHtml: null } });
    const pid = (await one<{ id: string }>(`INSERT INTO weekly_live_plans (air_date, cohort_id, status, live_session_id, session_origin) VALUES ('2099-12-07', '${COHORT}', 'chosen', '${id}', 'created') RETURNING id`)).id;
    const tid = (await one<{ id: string }>(`INSERT INTO weekly_live_topics (plan_id, rank, week, title, teach, viral, convert, topic_score) VALUES ('${pid}', 1, 8, 'Stop Doing It Nightly', 90, 90, 90, 90.4) RETURNING id`)).id;
    await sequelize.query(`UPDATE weekly_live_plans SET chosen_topic_id = '${tid}' WHERE id = '${pid}'`);
    await sequelize.query(`INSERT INTO weekly_live_briefs (plan_id, topic_id, status, bc_todo_id, bc_todo_url) VALUES ('${pid}', '${tid}', 'ready', 5, 'https://3.basecamp.com/x/todos/5')`);
    const w = await svc.getWorkspace(id);
    expect(w.plan).toEqual({ id: pid, status: 'chosen', origin: 'created', topic: { title: 'Stop Doing It Nightly', week: 8, score: 90.4 } });
    expect(w.deck).toMatchObject({ saved: true, studio: true }); expect(w.deck.slides).toHaveLength(1);
    expect(w.brief).toEqual({ status: 'ready', todoUrl: 'https://3.basecamp.com/x/todos/5' });
    expect(w.checklist.filter((c) => c.state !== 'done').map((c) => c.key)).toEqual(['proof']);
  });

  it('marking the proof ready twice keeps the first time and person; unmarking clears it', async () => {
    const id = await session(null);
    await svc.setProofReady(id, true, 'ali@example.com');
    const first = await one<{ at: string; by: string }>(`SELECT proof_ready_at::text AS at, proof_ready_by AS by FROM weekly_live_session_checks WHERE session_id = '${id}'`);
    const again = await svc.setProofReady(id, true, 'someone@example.com');
    expect(await one(`SELECT proof_ready_at::text AS at, proof_ready_by AS by FROM weekly_live_session_checks WHERE session_id = '${id}'`)).toEqual(first);
    expect(again.checklist.find((c) => c.key === 'proof')!.state).toBe('done');
    expect((await svc.setProofReady(id, false, 'ali@example.com')).checklist.find((c) => c.key === 'proof')!.state).toBe('todo');
    expect(Number((await one<{ n: string }>(`SELECT count(*) n FROM weekly_live_session_checks WHERE session_id = '${id}'`)).n)).toBe(1);
  });

  it('an unknown session is a 404, for the read and the mark', async () => {
    await expect(svc.getWorkspace('97777777-7777-4777-8777-777777777777')).rejects.toMatchObject({ status: 404 });
    await expect(svc.setProofReady('97777777-7777-4777-8777-777777777777', true, 'a')).rejects.toMatchObject({ status: 404 });
  });
});
