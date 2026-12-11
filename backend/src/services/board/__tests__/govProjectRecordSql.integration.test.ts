/**
 * GP2 (CC-20261205-sch1): govProjectRecordSql against a REAL Postgres (the LATERAL joins, the latest qualification, the
 * active-member filter, superseded documents left out, the completed extraction only).
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts govProjectRecordSql.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops tables. CI gives every
 * integration suite its own database (scripts/ci/runIntegrationSuites.js), so the minimal tables here collide with nothing.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[govProjectRecordSql.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

const P = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const D1 = 'd1111111-1111-4111-8111-111111111111', D2 = 'd2222222-2222-4222-8222-222222222222', D3 = 'd3333333-3333-4333-8333-333333333333';
const I1 = 'a1111111-1111-4111-8111-111111111111', I2 = 'a2222222-2222-4222-8222-222222222222';

describeIfDb('govProjectRecordSql against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../govProjectRecordSql');
  const run = (sql: string, replacements: Record<string, unknown> = {}) => sequelize.query(sql, { replacements });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const [[{ d }]] = (await sequelize.query('SELECT current_database() AS d')) as [Array<{ d: string }>, unknown];
    if (/prod/i.test(d)) throw new Error(`Refusing to run against ${d}`);
    S = await import('../govProjectRecordSql');
    await run(`CREATE TABLE IF NOT EXISTS delivery_projects (id uuid PRIMARY KEY, name text)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_qualifications (id serial PRIMARY KEY, canonical_opportunity_id text, delivery_project_id uuid, decision text,
      requirements_json jsonb, source_snapshot jsonb, status text, version int)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_source_bundles (id serial PRIMARY KEY, qualification_key text, filename text, byte_size int, mime text, stored_name text, created_at timestamptz DEFAULT now())`);
    await run(`CREATE TABLE IF NOT EXISTS gov_extraction_jobs (id serial PRIMARY KEY, qualification_key text, status text, result_json jsonb, created_at timestamptz)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_documents (id uuid PRIMARY KEY, delivery_project_id uuid, doc_key text, title text, status text, admin_only boolean,
      order_index int, superseded boolean)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_document_versions (id serial PRIMARY KEY, document_id uuid, version int, created_at timestamptz, passes boolean, page_count int)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_gate_reviews (id serial PRIMARY KEY, document_id uuid, gate text, status text, decided_at timestamptz, updated_at timestamptz)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_document_gaps (id serial PRIMARY KEY, delivery_project_id uuid, doc_key text, section_key text, question text,
      resolution text, answer text, resolved_at timestamptz, created_at timestamptz DEFAULT now())`);
    await run(`CREATE TABLE IF NOT EXISTS platform_identities (id uuid PRIMARY KEY, primary_email text, display_name text)`);
    await run(`CREATE TABLE IF NOT EXISTS delivery_project_members (id serial PRIMARY KEY, delivery_project_id uuid, platform_identity_id uuid, delivery_role text,
      status text, revoked_at timestamptz, granted_at timestamptz DEFAULT now())`);
    await run(`CREATE TABLE IF NOT EXISTS gov_submission (id serial PRIMARY KEY, delivery_project_id uuid UNIQUE, status text, outcome text, exported_at timestamptz,
      externally_submitted_at timestamptz, acknowledged_at timestamptz, outcome_note text, outcome_recorded_at timestamptz, close_date date)`);

    await run(`INSERT INTO delivery_projects VALUES (:P, 'City IT'), (:O, 'Other')`, { P, O: OTHER });
    await run(`INSERT INTO gov_qualifications (canonical_opportunity_id, delivery_project_id, decision, requirements_json, status, version) VALUES
      ('gws:1', :P, 'pending_review', '{"v":1}', 'active', 1), ('gws:1', :P, 'pursue', '{"v":2}', 'active', 2), ('gws:1', :P, 'old', '{"v":3}', 'superseded', 3)`, { P });
    await run(`INSERT INTO gov_source_bundles (qualification_key, filename, byte_size, mime, stored_name) VALUES ('gws:1', 'rfp.zip', 100, 'application/zip', '/var/x/abc.zip'), ('gws:2', 'other.zip', 1, 'application/zip', 'y')`);
    await run(`INSERT INTO gov_extraction_jobs (qualification_key, status, result_json, created_at) VALUES
      ('gws:1', 'completed', '{"n":1}', '2026-12-01'), ('gws:1', 'completed', '{"n":2}', '2026-12-02'), ('gws:1', 'failed', '{"n":3}', '2026-12-03')`);
    await run(`INSERT INTO gov_proposal_documents VALUES (:D1, :P, 'technical', 'Technical', 'drafted', false, 1, false), (:D2, :P, 'forms', 'Forms', 'not_started', false, 2, false),
      (:D3, :P, 'old', 'Old', 'drafted', false, 0, true)`, { D1, D2, D3, P });
    await run(`INSERT INTO gov_proposal_document_versions (document_id, version, created_at, passes, page_count) VALUES (:D1, 1, '2026-12-01', false, 2), (:D1, 2, '2026-12-02', true, 4)`, { D1 });
    await run(`INSERT INTO gov_proposal_gate_reviews (document_id, gate, status, decided_at, updated_at) VALUES (:D1, 'silver', 'pending', null, '2026-12-01'), (:D1, 'gold', 'approved', '2026-12-03', '2026-12-03')`, { D1 });
    await run(`INSERT INTO gov_proposal_document_gaps (delivery_project_id, doc_key, section_key, question, resolution) VALUES (:P, 'technical', 's', 'Q?', 'open'), (:O, 'x', 'y', 'Other?', 'open')`, { P, O: OTHER });
    await run(`INSERT INTO platform_identities VALUES (:I1, 'ama@colaberry.com', 'Ama'), (:I2, 'gone@colaberry.com', 'Gone')`, { I1, I2 });
    await run(`INSERT INTO delivery_project_members (delivery_project_id, platform_identity_id, delivery_role, status, revoked_at) VALUES
      (:P, :I1, 'builder', 'active', null), (:P, :I2, 'builder', 'revoked', now())`, { P, I1, I2 });
    await run(`INSERT INTO gov_submission (delivery_project_id, status, outcome, close_date) VALUES (:P, 'preparing', 'pending', '2026-12-19')`, { P });
  });
  afterAll(async () => {
    await run(`DROP TABLE IF EXISTS delivery_projects, gov_qualifications, gov_source_bundles, gov_extraction_jobs, gov_proposal_documents,
      gov_proposal_document_versions, gov_proposal_gate_reviews, gov_proposal_document_gaps, platform_identities, delivery_project_members, gov_submission CASCADE`);
    await sequelize.close();
  });

  it('reads the latest active qualification, its files (no stored path), the latest completed extraction', async () => {
    const s = S.sqlRecordSource();
    expect(await s.qualification(P)).toMatchObject({ key: 'gws:1', title: 'City IT', decision: 'pursue', requirements: { v: 2 } });
    expect(await s.qualification(OTHER)).toBeNull();
    const files = await s.bundles('gws:1');
    expect(files).toEqual([{ filename: 'rfp.zip', byte_size: 100, mime: 'application/zip' }]);
    expect(await s.extraction('gws:1')).toEqual({ n: 2 });
    expect(await s.extraction('gws:none')).toBeNull();
  });

  it('documents: not superseded, ordered, with the latest version and latest gate review', async () => {
    const docs = await S.sqlRecordSource().documents(P);
    expect(docs.map((d) => d.doc_key)).toEqual(['technical', 'forms']);
    expect(docs[0]).toMatchObject({ version: 2, passes: true, page_count: 4, gate_status: 'approved', gate_name: 'gold' });
    expect(docs[1]).toMatchObject({ version: null, gate_status: null });
  });

  it('gaps, active members and the submission for this project only', async () => {
    const s = S.sqlRecordSource();
    expect((await s.gaps(P)).map((g) => g.question)).toEqual(['Q?']);
    expect(await s.members(P)).toEqual([{ name: 'Ama', email: 'ama@colaberry.com', role: 'builder' }]);
    expect(await s.submission(P)).toMatchObject({ status: 'preparing', outcome: 'pending' });
    expect(await s.submission(OTHER)).toBeNull();
  });
});
