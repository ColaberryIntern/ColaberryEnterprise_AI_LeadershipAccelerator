/**
 * INTEGRATION TEST (LB2.3, CC-20261201-hn2n): who may use the Library, on a REAL Postgres, through the shared D8 setup
 * (db/__tests__/helpers/libraryPlatformSchema.ts). Requires DATABASE_URL; the CI integration tier gives this file its own
 * empty database. Never point it at a real database.
 *
 * What it proves:
 *   D8  each person in the test data (approver, second approver, government member who is an active intern in the roster,
 *       domain manager through org_members, builder named by one display name) signs in with the real code flow and loads
 *       /api/board/me through the real routes, showing their domains and projects; the approver loads the real queue with
 *       the open need only an approver may answer; /api/board/gov shows the pursuit's build progress, assigned intern and the
 *       close date that comes only from its AI vetting. No SQL error is recorded, even a hidden one. The recorder reports each
 *       renamed table in turn (gov_qualifications, gov_ai_vettings, the four gov_proposal tables, cohort_memberships,
 *       persons, platform_identity_links, the three journey tables, job_search_inboxes, admissions_ops_identity_links), and
 *       the setup refuses a database that is not empty.
 *   C14 every internship state, an intern with several applications on emails that differ in case, a finished intern who
 *       still has management sections, and a failed internship lookup (an intern, unclear).
 *   C8  the database filter returns only live, approved versions whose audience the person may see, inside the query.
 *   Each permission-table person's role and gate, from the real identity, and checking twice changes nothing.
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../../db/__tests__/helpers/libraryPlatformSchema';
import type { LibraryAccessResult } from '../libraryAccessService';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryAccess.integration] SKIPPED: no DATABASE_URL. These prove Library access and D8 against a real Postgres; without one they are not evidence.');
}

const RENAMED = ['gov_qualifications', 'gov_ai_vettings', 'gov_proposal_document_gaps', 'gov_proposal_documents', 'gov_proposal_document_versions',
  'gov_proposal_gate_reviews', 'cohort_memberships', 'persons', 'platform_identity_links', 'explorer_journey_profiles', 'growth_journey_profiles',
  'growth_journey_enrollments', 'job_search_inboxes', 'admissions_ops_identity_links'];


// One schema, one seed and one app for every block below (the D8 setup runs once per database, so once per file).
jest.setTimeout(240_000);
let ps: PlatformSchema;
let S: typeof import('./fixtures/boardPlatformSeed');
let seed: import('./fixtures/peopleSeed').Seed;
let fresh: (label: string) => string;
let board: import('./fixtures/boardPlatformSeed').BoardSeed;
let request: typeof import('supertest');
let app: import('express').Express;
let access: (email: string, gate?: string) => Promise<LibraryAccessResult>;

if (HAS_DB) {
  beforeAll(async () => {
    process.env.TOOL_GRANT_APPROVERS = 'approver@lib.test,kes@lib.test';
    const { setupLibraryPlatformSchema } = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    S = await import('./fixtures/boardPlatformSeed');
    board = await S.seedBoardPlatform(ps.sequelize);
    const people = await import('./fixtures/peopleSeed');
    fresh = people.fresh;
    seed = await people.makeSeed(ps.sequelize);
    const express = (await import('express')).default;
    const { default: boardRouter } = await import('../../../routes/boardRoutes');
    app = express();
    app.use(express.json());
    app.use(boardRouter);
    request = (await import('supertest')).default;
    const { resolveBoardIdentity } = await import('../../board/boardIdentity');
    const { libraryAccessFor } = await import('../libraryAccessService');
    access = async (email, gate = 'everyone') => libraryAccessFor(await resolveBoardIdentity(email),
      { db: ps.sequelize, env: { BOARD_LIBRARY_AUDIENCE: gate, BOARD_LIBRARY_APPROVERS: S.APPROVER }, log: () => undefined });
    ps.assertNoSqlErrors();
  });
  // Safe when the setup failed: no schema means no recorder to check, and close works whether or not setup finished.
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

/** The real sign-in: a code from the service (its email sender replaced by a capture), then the real verify route. */
async function signIn(email: string): Promise<string> {
  const { startSignIn } = await import('../../board/boardSessionService');
  const { resolveBoardIdentity } = await import('../../board/boardIdentity');
  const state = fresh('state').replace(/[^0-9a-f]/g, '').padEnd(32, '0').slice(0, 32);
  let code = '';
  const sent = await startSignIn(email, state, async (e) => (await resolveBoardIdentity(e)).known, async (_e, c) => { code = c; return true; });
  expect(sent).toBe('sent');
  const res = await request(app).post('/api/board/session/verify').send({ email, code, state });
  expect(res.status).toBe(200);
  return String(res.body.token);
}
const me = async (email: string) => {
  const res = await request(app).get('/api/board/me').set('Authorization', `Bearer ${await signIn(email)}`);
  expect(res.status).toBe(200);
  return res.body;
};

describeIfDb('D8: each person loads the board through the real routes', () => {
  test('the approver: /me, and the real queue with the open need only an approver may answer', async () => {
    const token = await signIn(S.APPROVER);
    const who = (await request(app).get('/api/board/me').set('Authorization', `Bearer ${token}`)).body;
    expect(who).toMatchObject({ email: S.APPROVER, known: true, isApprover: true });
    expect(who.sections).toEqual(expect.arrayContaining(['gov_contracts', 'program']));
    const queue = await request(app).get('/api/board/queue').set('Authorization', `Bearer ${token}`);
    expect(queue.status).toBe(200);
    expect(queue.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'gov_need', id: `${board.deliveryProjectId}:approval:gold` })]));
    const gov = await request(app).get('/api/board/gov').set('Authorization', `Bearer ${token}`);
    expect(gov.body.contracts).toEqual([expect.objectContaining({ deliveryProjectId: board.deliveryProjectId, buildPct: 50, verified: 1, total: 2,
      closeDate: S.VETTED_CLOSE, interns: [{ name: 'Ivy Intern', email: S.INTERN }] })]);
  });
  test('the second approver: /me as an approver', async () => {
    expect(await me(S.KES)).toMatchObject({ email: S.KES, isApprover: true, known: true });
  });
  test('the government member (an active intern in the roster): /me and their own contract, without emails', async () => {
    const token = await signIn(S.INTERN);
    const who = (await request(app).get('/api/board/me').set('Authorization', `Bearer ${token}`)).body;
    expect(who).toMatchObject({ email: S.INTERN, known: true, isApprover: false, govMember: true, govProjects: [board.deliveryProjectId], name: 'Ivy Intern' });
    const gov = await request(app).get('/api/board/gov').set('Authorization', `Bearer ${token}`);
    expect(gov.body).toMatchObject({ scope: 'member', contracts: [expect.objectContaining({ deliveryProjectId: board.deliveryProjectId, interns: [{ name: 'Ivy Intern' }] })] });
    expect((await request(app).get('/api/board/queue').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
  test('the domain manager (an org_members row) and the builder (one display name): /me shows their domains', async () => {
    expect(await me(S.MANAGER)).toMatchObject({ known: true, agentDomains: ['platform'] });
    expect(await me(S.BUILDER)).toMatchObject({ known: true, agentDomains: ['curriculum'] });
  });
  test('their Library roles: approvers first, the intern and everyone without management sections are interns', async () => {
    expect((await access(S.APPROVER)).role).toBe('libraryApprover');
    expect((await access(S.KES)).role).toBe('boardApprover');
    expect(await access(S.INTERN)).toMatchObject({ role: 'intern', canUse: true, audiences: ['employees_and_interns'], unclear: null });
    expect((await access(S.MANAGER)).role).toBe('intern');
    expect((await access(S.BUILDER)).role).toBe('intern');
    expect(await access('nobody@lib.test')).toMatchObject({ role: 'unknown', canUse: false, audiences: [] });
  });
});

describeIfDb('D8: the SQL error recorder', () => {
  test.each(RENAMED.map((t) => [t]))('reports %s when it is renamed', async (table) => {
    const { resolveBoardIdentity } = await import('../../board/boardIdentity');
    const { listGovContractsFor } = await import('../../factory/govContractsList');
    const { collectProjectNeeds } = await import('../../factory/proposal/collectProjectNeeds');
    const { createLinkedPeople } = await import('../libraryPeople');
    const { sequelizePeopleQuery } = await import('../libraryAccessService');
    const sections = (await resolveBoardIdentity(S.APPROVER)).sections;
    const reads = async () => {
      await listGovContractsFor({ email: S.APPROVER, sections }).catch(() => undefined);
      await collectProjectNeeds(board.deliveryProjectId);
      await createLinkedPeople(sequelizePeopleQuery(ps.sequelize))(S.INTERN);
    };
    await reads();
    ps.assertNoSqlErrors();
    await ps.sequelize.query(`ALTER TABLE ${table} RENAME TO ${table}_lb23_off`);
    try { await reads(); } finally { await ps.sequelize.query(`ALTER TABLE ${table}_lb23_off RENAME TO ${table}`); }
    expect(ps.takeSqlErrors()).toEqual(expect.arrayContaining([{ code: '42P01', object: table }]));
    await reads();
  });

  test('the setup refuses a database that is not empty', async () => {
    // A fresh copy of the helper and of config/database: its own connection pool, on this (now full) database.
    await jest.isolateModulesAsync(async () => {
      const helper = await import('../../../db/__tests__/helpers/libraryPlatformSchema');
      try {
        await expect(helper.setupLibraryPlatformSchema()).rejects.toThrow(/refusing a database that is not empty/);
      } finally {
        await helper.closeLibraryPlatformSchema(); // already closed by the failed setup; calling it again is safe
      }
    });
  });
});

describeIfDb('C14: internship states, on the real lookup', () => {
  const states = (async () => (await import('../../internship/internshipStateMachine')).INTERNSHIP_STATES)();
  test('every internship state, for a person with management sections', async () => {
    for (const state of await states) {
      const email = `${fresh(`state ${state}`)}@lib.test`;
      await seed.application(await seed.staff(email), state);
      expect([state, (await access(email)).role]).toEqual([state, state === 'started' ? 'employee' : 'intern']);
    }
  });
  test('several applications on emails that differ in case: one not `started` is enough', async () => {
    const p = fresh('multi');
    const signInEmail = `${p}@lib.test`;
    await seed.application(await seed.staff(signInEmail), 'started');
    const other = await seed.enrollment(` ${p.toUpperCase()}@LIB.TEST `);
    await seed.application(other, 'started');
    expect((await access(signInEmail)).role).toBe('employee');
    await seed.application(other, 'completed');
    expect((await access(signInEmail)).role).toBe('intern');
  });
  test.each([['completed'], ['withdrawn'], ['removed'], ['rejected']])('a finished (%s) intern who still has management sections is an intern', async (state) => {
    const email = `${fresh(`finished ${state}`)}@lib.test`;
    await seed.application(await seed.staff(email, 'admin'), state);
    expect(await access(email)).toMatchObject({ role: 'intern', audiences: ['employees_and_interns'] });
  });
  test('a failed internship lookup makes an intern, never an employee', async () => {
    const email = `${fresh('nolookup')}@lib.test`;
    await seed.staff(email);
    await ps.sequelize.query('ALTER TABLE internship_applications RENAME TO internship_applications_lb23_off');
    let out: LibraryAccessResult;
    try { out = await access(email); } finally { await ps.sequelize.query('ALTER TABLE internship_applications_lb23_off RENAME TO internship_applications'); }
    expect(out).toMatchObject({ role: 'intern', unclear: 'internship_lookup' });
    expect(ps.takeSqlErrors()).toEqual([{ code: '42P01', object: 'internship_applications' }]);
  });
});

describeIfDb('gate and audiences', () => {
  test.each([['approvers', [false, false]], ['employees', [true, false]], ['everyone', [true, true]], ['everybody', [false, false]]])(
    'BOARD_LIBRARY_AUDIENCE=%s: [employee, intern] may use it %p', async (gate, expected) => {
      const employee = `${fresh('emp')}@lib.test`;
      await seed.staff(employee);
      expect([(await access(employee, gate)).canUse, (await access(S.INTERN, gate)).canUse]).toEqual(expected);
      expect((await access(S.APPROVER, gate)).canUse).toBe(true);
    });

  test('the database filter returns only live, approved versions with an audience the person may see', async () => {
    const { submitShare } = await import('../libraryStore');
    const { liveAudienceFilter } = await import('../libraryAccess');
    const p = fresh('lib');
    const make = async (name: string, status: string | null, audience: string | null) => {
      const r = await submitShare({ submitterEmail: S.APPROVER, idempotencyKey: `${p}-${name}`, share: { type: 'prompt', name: `${p} ${name}`, fields: { description: 'd' }, files: [] },
        checkResult: { blocked: false, findings: [] } }, { db: ps.sequelize });
      if (status) {
        await ps.sequelize.query("UPDATE library_versions SET status = 'approved', approved_audience = :audience, version_number = 1 WHERE id = :id", { replacements: { audience, id: r.versionId } });
        await ps.sequelize.query('UPDATE library_items SET live_version_id = :id WHERE id = :item', { replacements: { id: r.versionId, item: r.itemId } });
        if (status === 'pulled') await ps.sequelize.query("UPDATE library_versions SET status = 'pulled' WHERE id = :id", { replacements: { id: r.versionId } });
      }
    };
    await make('employees', 'approved', 'employees');
    await make('everyone', 'approved', 'employees_and_interns');
    await make('waiting', null, null);
    await make('pulled', 'pulled', 'employees_and_interns');
    const visible = async (audiences: string[]) => {
      const f = liveAudienceFilter(audiences);
      const [rows] = await ps.sequelize.query(`SELECT i.name FROM library_items i JOIN library_versions v ON v.item_id = i.id
        WHERE i.name LIKE :prefix AND ${f.sql} ORDER BY i.name`, { replacements: { prefix: `${p} %`, ...f.replacements } });
      return (rows as Array<{ name: string }>).map((r) => r.name.slice(p.length + 1));
    };
    const employee = `${fresh('emp')}@lib.test`;
    await seed.staff(employee);
    expect(await visible((await access(employee)).audiences)).toEqual(['employees', 'everyone']);
    expect(await visible((await access(S.INTERN)).audiences)).toEqual(['everyone']);
    expect(await visible((await access(S.INTERN, 'employees')).audiences)).toEqual([]);
    expect(await visible((await access('nobody@lib.test')).audiences)).toEqual([]);
  });

  test('checking twice gives the same answer and writes nothing', async () => {
    const count = async () => JSON.stringify((await ps.sequelize.query(`SELECT (SELECT count(*) FROM enrollments) e, (SELECT count(*) FROM internship_applications) a,
      (SELECT count(*) FROM board_sessions) s, (SELECT count(*) FROM library_events) le, (SELECT count(*) FROM platform_identities) i`))[0]);
    const before = await count();
    const first = await access(S.INTERN);
    expect(await access(S.INTERN)).toEqual(first);
    expect(await count()).toBe(before);
  });
});
