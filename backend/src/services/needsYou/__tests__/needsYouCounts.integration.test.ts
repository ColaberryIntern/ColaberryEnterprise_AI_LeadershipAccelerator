/**
 * AN3.1 against a REAL Postgres (the integration tier): every table-backed Needs you counter equals a direct COUNT on
 * its table, including a queue LARGER than the list's cap (lead queue page, content queue 100, capstone 50, placement
 * 200), where the list length would have been wrong. Minimal tables, only the columns the queries read.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts needsYouCounts.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops tables.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[needsYouCounts.integration] SKIPPED: no DATABASE_URL. See the header.');
}

jest.setTimeout(120_000);

const TABLES = ['maya_outbound_approvals', 'admissions_ops_approvals', 'lead_recommendations', 'capstone_review_approvals',
  'career_portfolio_pages', 'openclaw_responses', 'placement_review_items', 'placement_events', 'placement_interviews', 'enrollments'];

describeIfDb('Needs you counters against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let COUNTERS: typeof import('../needsYouCounters').COUNTERS;
  const n = async (sql: string): Promise<number> => Number(((await sequelize.query(sql))[0] as Array<{ n: string }>)[0].n);
  const OWNER = { sub: 'o', email: 'owner@example.test', role: 'admin', mgmt_role: 'owner' } as never;
  // A reviewer with no grants, which the list scopes to `[]` (careerMentorScopeService.visibleEnrollmentIds). Not
  // role 'admin': reviewerKind treats ANY role-admin token as unscoped, mgmt_role 'mentor' included, so a real mentor
  // token (scoped staff all carry role 'admin', authMiddleware.ts) gets the unscoped list. The counter mirrors the list
  // either way; a mentor never reaches this row, because the section gate refuses /api/admin/career to mentors
  // (needsYouRowGate.test.ts). The unscoped-mentor rule is pre-existing and flagged for Ali (M2), not changed here.
  const MENTOR_NO_ENROLLMENT = { sub: 'm', email: 'm@example.test', role: 'mentor', mgmt_role: 'mentor' } as never;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    ({ COUNTERS } = await import('../needsYouCounters'));
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const t of TABLES) await sequelize.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    const ddl = [
      `CREATE TABLE enrollments (id uuid PRIMARY KEY, full_name text, cohort_id uuid)`,
      `CREATE TABLE maya_outbound_approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text NOT NULL)`,
      `CREATE TABLE admissions_ops_approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text NOT NULL)`,
      `CREATE TABLE lead_recommendations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text NOT NULL, campaign_id uuid)`,
      `CREATE TABLE capstone_review_approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), enrollment_id uuid, record_id uuid, decision text, requested_at timestamptz DEFAULT NOW())`,
      `CREATE TABLE career_portfolio_pages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), enrollment_id uuid, slug text, review_requested_at timestamptz)`,
      `CREATE TABLE openclaw_responses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), post_status text, execution_type text, platform text, created_at timestamptz DEFAULT NOW())`,
      `CREATE TABLE placement_review_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, source_event_id text, enrollment_id uuid, interview_id uuid,
        summary jsonb, created_at timestamptz DEFAULT NOW(), status text NOT NULL)`,
      `CREATE TABLE placement_interviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), enrollment_id uuid, state text NOT NULL, confirm_done_at timestamptz,
        confirm_attempts int NOT NULL DEFAULT 0, booking_link_round text, booking_link_sent_at timestamptz, starts_at timestamptz, updated_at timestamptz DEFAULT NOW())`,
      `CREATE TABLE placement_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_event_id text, created_at timestamptz DEFAULT NOW())`,
    ];
    for (const sql of ddl) await sequelize.query(sql);

    const E = '74444444-4444-4444-8444-444444444444';
    await sequelize.query(`INSERT INTO enrollments (id, full_name) VALUES ('${E}', 'Sample Learner')`);
    const seed = [
      `INSERT INTO maya_outbound_approvals (status) SELECT 'pending_approval' FROM generate_series(1, 3)`,
      `INSERT INTO maya_outbound_approvals (status) VALUES ('sent'), ('rejected')`,
      `INSERT INTO admissions_ops_approvals (status) SELECT 'open' FROM generate_series(1, 4)`,
      `INSERT INTO admissions_ops_approvals (status) VALUES ('resolved')`,
      `INSERT INTO lead_recommendations (status) SELECT 'pending' FROM generate_series(1, 205)`,
      `INSERT INTO lead_recommendations (status) VALUES ('approved'), ('rejected')`,
      `INSERT INTO capstone_review_approvals (enrollment_id, decision) SELECT '${E}', NULL FROM generate_series(1, 55)`,
      `INSERT INTO capstone_review_approvals (enrollment_id, decision) VALUES ('${E}', 'approved'), ('${E}', 'changes_requested')`,
      `INSERT INTO career_portfolio_pages (enrollment_id, slug, review_requested_at) SELECT '${E}', 's' || g, NOW() FROM generate_series(1, 4) g`,
      `INSERT INTO career_portfolio_pages (enrollment_id, slug, review_requested_at) VALUES ('${E}', 'settled', NULL)`,
      // 105 human-posted rows across the three OR branches (over the list's 100 cap), and rows that must not count.
      `INSERT INTO openclaw_responses (post_status, execution_type, platform) SELECT 'ready_to_post', 'manual_posting', 'reddit' FROM generate_series(1, 40)`,
      `INSERT INTO openclaw_responses (post_status, execution_type, platform) SELECT 'approved', 'human_execution', 'quora' FROM generate_series(1, 40)`,
      `INSERT INTO openclaw_responses (post_status, execution_type, platform) SELECT 'ready_to_post', 'auto', 'linkedin' FROM generate_series(1, 25)`,
      `INSERT INTO openclaw_responses (post_status, execution_type, platform) VALUES ('draft', 'manual_posting', 'reddit'), ('ready_to_post', 'auto', 'reddit'), ('posted', 'human_execution', 'medium')`,
      // Placement: 201 open items (over the 200 cap), 2 resolved, 1 open of a kind the desk does not show (itemView drops it); 2 interviews in review, 1 in review with NO enrollment row
      // (the list's inner JOIN drops it, so the count must too); 1 gave-up confirm, 1 under the cap; 1 held reply.
      `INSERT INTO placement_review_items (kind, source_event_id, enrollment_id, status) SELECT 'low_confidence', 'e:' || g, '${E}', 'open' FROM generate_series(1, 201) g`,
      `INSERT INTO placement_review_items (kind, source_event_id, enrollment_id, status) VALUES ('low_confidence', 'r1', '${E}', 'resolved'), ('not_booked', 'r2', '${E}', 'resolved'), ('retired_kind', 'x1', '${E}', 'open')`,
      `INSERT INTO placement_interviews (enrollment_id, state) VALUES ('${E}', 'review'), ('${E}', 'review'), ('84444444-4444-4444-8444-444444444444', 'review')`,
      `INSERT INTO placement_interviews (enrollment_id, state, confirm_attempts) VALUES ('${E}', 'booked', 3), ('${E}', 'booked', 1)`,
    ];
    for (const sql of seed) await sequelize.query(sql);
    const [[held]] = await sequelize.query(`INSERT INTO placement_interviews (enrollment_id, state, booking_link_round) VALUES ('${E}', 'new', 'first') RETURNING id`) as unknown as [[{ id: string }]];
    await sequelize.query(`INSERT INTO placement_events (source_event_id) VALUES ('booking_link_held:${held.id}:first')`);
    await sequelize.query(`INSERT INTO placement_interviews (enrollment_id, state, booking_link_round) VALUES ('${E}', 'new', 'first')`); // no held event: not counted
  });

  afterAll(async () => {
    for (const t of TABLES) await sequelize.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    await sequelize.close();
  });

  it('Maya outbound equals COUNT(*) WHERE status = pending_approval', async () => {
    expect(await COUNTERS.maya_outbound(OWNER)).toBe(await n(`SELECT COUNT(*) AS n FROM maya_outbound_approvals WHERE status = 'pending_approval'`));
    expect(await COUNTERS.maya_outbound(OWNER)).toBe(3);
  });

  it('Admissions & Ops approvals equals COUNT(*) WHERE status = open', async () => {
    expect(await COUNTERS.admissions_approvals(OWNER)).toBe(await n(`SELECT COUNT(*) AS n FROM admissions_ops_approvals WHERE status = 'open'`));
  });

  it('Lead queue equals COUNT(*) WHERE status = pending, past the page size', async () => {
    expect(await COUNTERS.lead_queue(OWNER)).toBe(await n(`SELECT COUNT(*) AS n FROM lead_recommendations WHERE status = 'pending'`));
    expect(await COUNTERS.lead_queue(OWNER)).toBe(205);
  });

  it('Portfolio reviews equals undecided capstone reviews plus requested pages, past the capstone list cap of 50', async () => {
    const direct = await n(`SELECT (SELECT COUNT(*) FROM capstone_review_approvals WHERE decision IS NULL)
      + (SELECT COUNT(*) FROM career_portfolio_pages WHERE review_requested_at IS NOT NULL) AS n`);
    expect(await COUNTERS.portfolio_reviews(OWNER)).toBe(direct);
    expect(direct).toBe(59);
  });

  it('a reviewer with no grants counts 0 (the same [] scope the list uses), not everything', async () => {
    expect(await COUNTERS.portfolio_reviews(MENTOR_NO_ENROLLMENT)).toBe(0);
  });

  it('a role-admin mentor token counts exactly what its own list scope gives (the pre-existing unscoped rule, mirrored)', async () => {
    const { visibleEnrollmentIds } = await import('../../career/careerMentorScopeService');
    const token = { sub: 'm2', email: 'm2@example.test', role: 'admin', mgmt_role: 'mentor' };
    const scope = await visibleEnrollmentIds({ ...token, enrollmentId: null });
    expect(scope).toBeNull();
    expect(await COUNTERS.portfolio_reviews(token as never)).toBe(59);
  });

  it('Content queue equals a direct COUNT of the human-posted filter, past the list cap of 100', async () => {
    const direct = await n(`SELECT COUNT(*) AS n FROM openclaw_responses WHERE post_status IN ('ready_to_post', 'approved')
      AND (execution_type IN ('manual_posting', 'human_execution') OR platform IN ('linkedin', 'medium'))`);
    expect(await COUNTERS.content_queue(OWNER)).toBe(direct);
    expect(direct).toBe(105);
  });

  it('Placement reviews equals the four desk queues counted directly, past the list cap of 200', async () => {
    const direct = await n(`SELECT
        (SELECT COUNT(*) FROM placement_review_items WHERE status = 'open' AND kind <> 'retired_kind')
      + (SELECT COUNT(*) FROM placement_interviews i JOIN enrollments e ON e.id = i.enrollment_id WHERE i.state = 'review')
      + (SELECT COUNT(*) FROM placement_interviews i JOIN enrollments e ON e.id = i.enrollment_id WHERE i.state = 'booked' AND i.confirm_done_at IS NULL AND i.confirm_attempts >= 3)
      + (SELECT COUNT(*) FROM placement_interviews i JOIN placement_events x ON x.source_event_id = 'booking_link_held:' || i.id || ':' || i.booking_link_round
          WHERE i.state = 'new' AND i.booking_link_round IS NOT NULL AND i.booking_link_sent_at IS NULL) AS n`);
    expect(await COUNTERS.placement_reviews(OWNER)).toBe(direct);
    expect(direct).toBe(201 + 2 + 1 + 1);
    const { queueStore } = await import('../../placement/careerDeskStore');
    expect((await queueStore.openItems()).length).toBe(200); // the list stops at its cap; the count does not
  });

  it('counting twice changes nothing (read only)', async () => {
    const before = await n(`SELECT COUNT(*) AS n FROM placement_review_items`);
    await COUNTERS.placement_reviews(OWNER);
    await COUNTERS.placement_reviews(OWNER);
    expect(await n(`SELECT COUNT(*) AS n FROM placement_review_items`)).toBe(before);
  });
});
