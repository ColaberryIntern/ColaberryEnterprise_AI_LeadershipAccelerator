/**
 * GP1b / GP2b (CC-20261205-sch1): the batched need-count SQL (sqlNeedRows) against a REAL Postgres: IN (:ids) over a uuid
 * column with several ids, `::text AS pid`, the open-only / resolved-only filters, the current-version join and the Gold
 * gate join, and the counts end to end (needCountsFrom) agreeing with the one-project shaping.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts govNeedCounts.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production: it creates and drops tables. CI gives every
 * integration suite its own database (scripts/ci/runIntegrationSuites.js), so the minimal tables here collide with nothing.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[govNeedCounts.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', OTHER = '33333333-3333-4333-8333-333333333333';
const DA = 'da111111-1111-4111-8111-111111111111', VA = 'fa111111-1111-4111-8111-111111111111';
const need = (key: string, blocking: 'fatal' | 'score') => JSON.stringify({ kind: 'fact', key, ask: key, why: '', usedIn: [{ docKey: 'technical' }], format: 'text', blocking });

describeIfDb('govNeedCounts SQL against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let N: typeof import('../govNeedCounts');
  const run = (sql: string, replacements: Record<string, unknown> = {}) => sequelize.query(sql, { replacements });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const [[{ d }]] = (await sequelize.query('SELECT current_database() AS d')) as [Array<{ d: string }>, unknown];
    if (/prod/i.test(d)) throw new Error(`Refusing to run against ${d}`);
    N = await import('../govNeedCounts');
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_document_gaps (id serial PRIMARY KEY, delivery_project_id uuid NOT NULL, need jsonb, suggestions jsonb,
      resolution text NOT NULL DEFAULT 'open', need_key text)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_documents (id uuid PRIMARY KEY, delivery_project_id uuid NOT NULL, doc_key text, superseded boolean DEFAULT false,
      current_version_id uuid)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_document_versions (id uuid PRIMARY KEY, findings jsonb, passes boolean)`);
    await run(`CREATE TABLE IF NOT EXISTS gov_proposal_gate_reviews (id serial PRIMARY KEY, document_id uuid, gate text, status text)`);
    const gap = (pid: string, json: string | null, resolution = 'open', key: string | null = null) =>
      run(`INSERT INTO gov_proposal_document_gaps (delivery_project_id, need, suggestions, resolution, need_key) VALUES (:pid, CAST(:json AS jsonb), '[]', :resolution, :key)`,
        { pid, json, resolution, key });
    await gap(A, need('a1', 'fatal'));
    await gap(A, need('a2', 'score'));
    await gap(A, need('a3', 'fatal')); // resolved below
    await gap(A, null, 'answered', 'a3');
    await gap(A, need('closed', 'fatal'), 'answered'); // not open: never read as a need
    await gap(B, need('b1', 'score'));
    await gap(OTHER, need('x', 'fatal')); // not asked for
    await gap(A, null); // an open gap with no need: not a need
    // A's one document passes on its current version, Gold not given: the Gold approval need (score) appears.
    await run(`INSERT INTO gov_proposal_document_versions VALUES (:v, '[]', true)`, { v: VA });
    await run(`INSERT INTO gov_proposal_documents (id, delivery_project_id, doc_key, current_version_id) VALUES (:d, :pid, 'technical', :v)`, { d: DA, pid: A, v: VA });
    await run(`INSERT INTO gov_proposal_gate_reviews (document_id, gate, status) VALUES (:d, 'silver', 'approved')`, { d: DA });
  });
  afterAll(async () => {
    await run('DROP TABLE IF EXISTS gov_proposal_document_gaps, gov_proposal_documents, gov_proposal_document_versions, gov_proposal_gate_reviews CASCADE');
    await sequelize.close();
  });

  it('reads every asked project at once, pid as text, open gaps with a need, resolved keys, current versions', async () => {
    const rows = await N.sqlNeedRows([A, B]);
    expect(new Set(rows.gaps.map((g) => g.pid))).toEqual(new Set([A, B]));
    expect(rows.gaps.every((g) => typeof g.pid === 'string')).toBe(true);
    expect(rows.gaps.map((g) => (g.need as { key: string }).key).sort()).toEqual(['a1', 'a2', 'a3', 'b1']);
    expect(rows.resolved).toEqual([{ pid: A, need_key: 'a3' }]);
    expect(rows.versions).toEqual([expect.objectContaining({ pid: A, doc_key: 'technical', passes: true, gold_status: null })]);
  });

  it('a single id and an id with no rows work too', async () => {
    expect((await N.sqlNeedRows([B])).gaps.map((g) => g.pid)).toEqual([B]);
    expect(await N.sqlNeedRows(['44444444-4444-4444-8444-444444444444'])).toEqual({ gaps: [], versions: [], resolved: [] });
  });

  it('end to end: the counts per project for an approver', async () => {
    const out = await N.withNeedCounts([{ projectId: A }, { projectId: B }], { isApprover: true });
    // A: a1 (fatal), a2 (score), Gold approval (score; approver only); a3 resolved, "closed" not open.
    expect(out).toEqual([{ projectId: A, openNeeds: 3, blockingNeeds: 1 }, { projectId: B, openNeeds: 1, blockingNeeds: 0 }]);
    const intern = await N.withNeedCounts([{ projectId: A }], { isApprover: false });
    expect(intern).toEqual([{ projectId: A, openNeeds: 2, blockingNeeds: 1 }]); // no approval need for a non-approver
  });
});
