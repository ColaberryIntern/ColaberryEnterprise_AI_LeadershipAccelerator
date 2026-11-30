/**
 * The Live tab (WL5.1, WL5.3) against a REAL Postgres (CI integration tier, one database per suite), with
 * the live-class tables made by their own ensureLiveSessionSchema: 100 checked-in guests, a deck
 * broadcasting, pulse from guests and members, a chat escalation and private questions.
 * Checks the one read (shape, counts, p95 under 150 ms) and the answers (posted to the class chat once,
 * a private question never with who asked).
 * SKIPS without DATABASE_URL. Never point it at production: it creates and drops tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[liveStatus.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(180_000);

describeIfDb('the Live tab against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let status: typeof import('../liveStatus');
  let answers: typeof import('../liveQuestions');
  const COHORT = '98888888-8888-4888-8888-888888888888';
  const DECK = '<script type="application/json" id="deckdata">[{"title":"Cold open","min":3},{"title":"The 2 AM test","min":5},{"title":"Build it live","min":10}]</script>';
  const all = async <T>(sql: string): Promise<T[]> => (await sequelize.query(sql))[0] as T[];
  const one = async <T>(sql: string): Promise<T> => (await all<T>(sql))[0];
  let SID = '';

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    status = await import('../liveStatus');
    answers = await import('../liveQuestions');
    const { default: LiveSession } = await import('../../../../models/LiveSession');
    const { ensureLiveSessionSchema } = await import('../../../../db/ensureLiveSessionSchema');
    const { ensureWeeklyLiveSchema } = await import('../../../../db/ensureWeeklyLiveSchema');
    await sequelize.query('CREATE TABLE IF NOT EXISTS cohorts (id UUID PRIMARY KEY, name VARCHAR(200))');
    await sequelize.query('CREATE TABLE IF NOT EXISTS curriculum_modules (id UUID PRIMARY KEY)');
    await sequelize.query('CREATE TABLE IF NOT EXISTS enrollments (id UUID PRIMARY KEY)');
    await sequelize.query(`INSERT INTO cohorts (id, name) VALUES ('${COHORT}', 'Cohort - December 2099') ON CONFLICT DO NOTHING`);
    await LiveSession.sync();
    await ensureLiveSessionSchema();
    await ensureWeeklyLiveSchema();

    SID = (await one<{ id: string }>(`INSERT INTO live_sessions (id, cohort_id, session_number, title, session_date, start_time, end_time, session_type, status, meeting_link, zoom_meeting_id, kit_config_json)
      VALUES (gen_random_uuid(), '${COHORT}', 5, 'Stop Doing It Nightly', '2099-12-14', '18:30', '19:30', 'core', 'live', 'https://colaberry.zoom.us/j/8563379136', '8563379136', '${JSON.stringify({ customDeck: { html: DECK } })}'::jsonb) RETURNING id`)).id;
    await sequelize.query(`INSERT INTO session_guests (session_id, name, email, email_lower, awaiting_class, pulse_state, created_at, updated_at)
      SELECT '${SID}', 'Guest ' || g, 'g' || g || '@example.com', 'g' || g || '@example.com', false, CASE WHEN g <= 6 THEN 'stuck' WHEN g <= 40 THEN 'building' ELSE NULL END, NOW(), NOW() FROM generate_series(1, 100) g`);
    await sequelize.query(`INSERT INTO session_guests (session_id, name, email, email_lower, awaiting_class, created_at, updated_at) VALUES ('${SID}', 'Early Bird', 'early@example.com', 'early@example.com', true, NOW(), NOW())`);
    const e1 = (await one<{ id: string }>('INSERT INTO enrollments (id) VALUES (gen_random_uuid()) RETURNING id')).id;
    await sequelize.query(`INSERT INTO session_pulse (session_id, enrollment_id, state, updated_at) VALUES ('${SID}', '${e1}', 'stuck', NOW())`);
    await sequelize.query(`INSERT INTO session_broadcast (session_id, state, updated_at) VALUES ('${SID}', '{"slide_index":1,"title":"The 2 AM test","phase":"status","follow":{"heading":"Run it once by hand"},"next_title":"Build it live"}', NOW())`);
  });
  afterAll(async () => { await sequelize.close(); });

  const guestId = async (n: number) => (await one<{ id: string }>(`SELECT id FROM session_guests WHERE session_id = '${SID}' AND email_lower = 'g${n}@example.com'`)).id;
  const ask = async (n: number, content: string) => (await one<{ id: string }>(`INSERT INTO session_guest_questions (session_id, guest_id, sender_name, content, created_at) VALUES ('${SID}', '${await guestId(n)}', 'Guest ${n}', '${content}', NOW()) RETURNING id`)).id;
  const escalate = async (content: string) => {
    const msg = (await one<{ id: string }>(`INSERT INTO session_live_chat (session_id, kind, guest_id, display_name, content, created_at) VALUES ('${SID}', 'attendee', '${await guestId(2)}', 'Guest 2', '${content}', NOW()) RETURNING id`)).id;
    return (await one<{ id: string }>(`INSERT INTO session_chat_escalations (session_id, message_id, question, options, status, created_at) VALUES ('${SID}', '${msg}', '${content}', '["Yes, nightly","No, on demand"]', 'pending', NOW()) RETURNING id`)).id;
  };
  const chat = () => all<{ display_name: string; content: string }>(`SELECT display_name, content FROM session_live_chat WHERE session_id = '${SID}' AND kind = 'assistant' ORDER BY created_at`);

  it('reads the room: who is in, the slide and the next one, the pulse, the link, recording unknown', async () => {
    const s = await status.getLiveStatus(SID);
    expect(s.state).toBe('live');
    expect([s.checkedIn, s.waiting]).toEqual([100, 1]);
    expect(s.slide).toMatchObject({ index: 1, number: 2, title: 'The 2 AM test', follow: 'Run it once by hand', nextTitle: 'Build it live' });
    expect(s.slides).toBe(3);
    expect(s.pulse).toEqual({ here: 0, building: 34, stuck: 7, finished: 0 });
    expect(s.session).toMatchObject({ meetingLink: 'https://colaberry.zoom.us/j/8563379136', zoomMeetingId: '8563379136' });
    expect(s.recording.state).toBe('unknown');
  });

  it('a deck that stopped broadcasting reads as paused, an unknown class as 404', async () => {
    expect((await status.getLiveStatus(SID, new Date(Date.now() + status.LIVE_WINDOW_MS + 60_000))).state).toBe('paused');
    await expect(status.getLiveStatus('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ status: 404 });
  });

  it('answers fast enough to poll every 3 seconds: p95 under 150 ms with 100 guests', async () => {
    await status.getLiveStatus(SID); // warm the pool
    const times: number[] = [];
    for (let k = 0; k < 40; k++) { const t0 = process.hrtime.bigint(); await status.getLiveStatus(SID); times.push(Number(process.hrtime.bigint() - t0) / 1e6); }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1];
    // eslint-disable-next-line no-console
    console.log(`[liveStatus.integration] p50 ${times[19].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThan(150);
  });

  it('a private question is answered once, posted without who asked, and leaves the list', async () => {
    const qid = await ask(5, 'Can I schedule it from my laptop?');
    expect((await status.getLiveStatus(SID)).questions.map((q) => q.id)).toContain(qid);
    const before = (await chat()).length;
    const both = await Promise.allSettled([answers.answerPrivateQuestion(SID, qid, { text: 'Yes, cron or Task Scheduler.', by: 'ali@example.com' }), answers.answerPrivateQuestion(SID, qid, { text: 'Yes, cron or Task Scheduler.', by: 'ali@example.com' })]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(both.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const posted = (await chat()).slice(before);
    expect(posted).toEqual([{ display_name: 'Ali', content: 'Q: Can I schedule it from my laptop?\nA: Yes, cron or Task Scheduler.' }]);
    expect(posted[0].content).not.toContain('Guest 5');
    expect((await status.getLiveStatus(SID)).questions.map((q) => q.id)).not.toContain(qid);
  });

  it('answered out loud closes a private question without posting', async () => {
    const qid = await ask(6, 'Will this be recorded?');
    const before = (await chat()).length;
    await expect(answers.answerPrivateQuestion(SID, qid, { outLoud: true, by: 'a' })).resolves.toEqual({ posted: false });
    expect((await chat()).length).toBe(before);
    expect((await status.getLiveStatus(SID)).questions.map((q) => q.id)).not.toContain(qid);
  });

  it('a question from another class is a 404', async () => {
    const qid = await ask(7, 'Other class?');
    await expect(answers.answerPrivateQuestion('00000000-0000-4000-8000-000000000000', qid, { text: 'x', by: 'a' })).rejects.toMatchObject({ status: 404 });
  });

  it('a chat escalation is answered with an option, posted to the class chat once', async () => {
    const eid = await escalate('Should it run nightly?');
    expect((await status.getLiveStatus(SID)).escalations.find((e) => e.id === eid)).toMatchObject({ options: ['Yes, nightly', 'No, on demand'], askedBy: 'Guest 2' });
    const before = (await chat()).length;
    await expect(answers.answerChatEscalation(SID, eid, { choice: 1 })).resolves.toEqual({ posted: true });
    await expect(answers.answerChatEscalation(SID, eid, { choice: 1 })).rejects.toMatchObject({ status: 409 });
    expect((await chat()).slice(before).map((c) => c.content)).toEqual(['@Guest 2 No, on demand']);
    expect((await status.getLiveStatus(SID)).escalations.map((e) => e.id)).not.toContain(eid);
  });
});
