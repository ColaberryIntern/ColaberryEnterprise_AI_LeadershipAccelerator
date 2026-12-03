/**
 * INTEGRATION TEST (LB2.6, CC-20261201-hn2n): the Release 2 gate's unsafe shares and real decisions, through the REAL board
 * routes (boardRoutes mounted in Express, as server.ts mounts it) and the REAL sign-in (POST /api/board/session/start and
 * /verify; only the code mail is mocked), on a REAL Postgres built by the shared D8 setup
 * (db/__tests__/helpers/libraryPlatformSchema.ts). Requires DATABASE_URL; the CI integration tier gives this file its own
 * empty database. Never point it at a real database. Every test fails if any SQL error was recorded that it did not cause
 * on purpose (D8).
 *
 * What it proves (plan LB2.6 "Tests" and "Acceptance"):
 *   unsafe     every blocked example of the shared safety-check file (T1 load-time, T2 paths and names, T3 secrets, T14
 *              sizes, C6/C6b/C7 skill and prompt rules), sent as a share: refused with the exact status, error_class and
 *              findings the server's own check gives, no secret echoed, and every Library table's row count unchanged.
 *              Also: the board saying "clean" (T3), a body over the size limit (413, T14), 21 files, an extra property, a
 *              hidden item named as itemId (T4/C5, the same 404 as a missing one), the gate closed (LibraryClosed), and a
 *              missing Library index (readiness 503, T15; the rest of the board still answers)
 *   happy      an employee shares, the Library approver approves from the queue and tracker, the employee reads it
 *   decisions  approve (each audience: who can then read it, C8), send back and reject (the note reaches the sender only),
 *              an update going live as version 2, OwnShare (T6), IdentityUnclear after a lead is deleted (C15), NotAllowed
 *              for Kes, an employee and an intern, ContentChanged and LiveVersionChanged (C4/T5); state unchanged on refusal
 *   offline    the database connection is terminated part way through a share and part way through a decision: an error
 *              answer, nothing saved, and the same request afterwards succeeds once
 *   largest    a skill at every limit at once is saved, approved and read back byte for byte; one byte, one field byte or
 *              one file more is refused and nothing is saved
 *   at once    six shares from one person (five saved, one DailyLimit), one key twice (one row), approve and reject
 *              together (one decision), twenty reads (identical answers)
 *   replay     every write repeated: share, withdraw, approve, send back, reject and the sign-in code; no new row anywhere
 *   T16/C10    no Library answer in this file was 401 or 403, and every refusal carried an error_class and correlation id
 */
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../db/__tests__/helpers/libraryPlatformSchema';
import type { Seed } from '../../services/library/__tests__/fixtures/peopleSeed';
import { createBoardClient, key, largestSkill, libraryCounts, offlinePartway, prompt, SECRETS, unsafeExamples, type Auth } from './fixtures/libraryRouteHarness';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryUnsafeShares.integration] SKIPPED: no DATABASE_URL. These prove the Library routes against a real Postgres; without one they are not evidence.');
}

const mockCodes = new Map<string, string>();
jest.mock('../../services/board/boardCodeEmail', () => ({
  sendBoardSignInCode: jest.fn(async (email: string, code: string) => { mockCodes.set(String(email).trim().toLowerCase(), code); return true; }),
}));

jest.setTimeout(240_000);
let ps: PlatformSchema;
let db: import('sequelize').Sequelize;
let seed: Seed;
let B: typeof import('../../services/library/__tests__/fixtures/boardPlatformSeed');
let client: ReturnType<typeof createBoardClient>;
let checkShare: typeof import('../../services/library/libraryCheck').checkShare;
let schemas: typeof import('../board/boardLibrarySchemas');
let libraryBoot: typeof import('../../boot/libraryBoot');
const who: Record<'ali' | 'kes' | 'ivy', Auth> = {} as never;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const EXAMPLE_COUNT = unsafeExamples().length;
let people = 0;

if (HAS_DB) {
  beforeAll(async () => {
    process.env.TOOL_GRANT_APPROVERS = 'approver@lib.test,kes@lib.test';
    process.env.BOARD_LIBRARY_APPROVERS = 'approver@lib.test';
    process.env.BOARD_LIBRARY_AUDIENCE = 'everyone';
    // G7: the per-minute Library limit is per board session; this suite sends far more than 120 from one session (the
    // threat list alone is 240 shares), and the limit itself is proven in boardLibraryRateLimit.test.ts.
    process.env.BOARD_LIBRARY_RATE_LIMIT = '100000';
    const { setupLibraryPlatformSchema } = await import('../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    seed = await (await import('../../services/library/__tests__/fixtures/peopleSeed')).makeSeed(db);
    B = await import('../../services/library/__tests__/fixtures/boardPlatformSeed');
    await B.seedBoardPlatform(db);
    ({ checkShare } = await import('../../services/library/libraryCheck'));
    schemas = await import('../board/boardLibrarySchemas');
    libraryBoot = await import('../../boot/libraryBoot');
    const express = (await import('express')).default;
    const { default: boardRouter } = await import('../boardRoutes');
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json({ limit: '5mb' }));
    app.use(boardRouter);
    client = createBoardClient(app, mockCodes);
    who.ali = await client.signIn(B.APPROVER);
    who.kes = await client.signIn(B.KES);
    who.ivy = await client.signIn(B.INTERN);
    ps.assertNoSqlErrors();
  });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => { await closeLibraryPlatformSchema(); });
}

/** A new employee (an enrollment with a management role), signed in through the real routes. */
async function employee(label: string): Promise<{ email: string; auth: Auth }> {
  const email = `${label}.${++people}.${Date.now() % 100000}@unsafe.test`;
  await seed.staff(email);
  return { email, auth: await client.signIn(email) };
}
const counts = () => libraryCounts(db);
const share = (auth: Auth, body: object) => client.call(auth, 'post', '/api/board/library/shares', body);
const shareOk = async (auth: Auth, s: object, itemId?: string) => {
  const res = await share(auth, { idempotencyKey: key('share'), share: s, ...(itemId ? { itemId } : {}) });
  if (res.status !== 201) throw new Error(`share answered ${res.status} ${res.body?.error_class}`);
  return res.body as { itemId: string; versionId: string; sha256: string };
};
const track = (auth: Auth, id: string) => client.call(auth, 'get', `/api/board/track/library/${id}`);
type DecideExtra = { decisionKey?: string; sha256?: string; expectedLiveVersionId?: string | null; audience?: string; note?: string };
async function decideBody(versionId: string, decision: 'approve' | 'send_back' | 'reject', o: DecideExtra = {}) {
  const t = (await track(who.ali, versionId)).body;
  return {
    decision, decisionKey: o.decisionKey ?? key('d'), sha256: o.sha256 ?? t.sha256,
    expectedLiveVersionId: o.expectedLiveVersionId !== undefined ? o.expectedLiveVersionId : t.expectedLiveVersionId,
    ...(decision === 'approve' ? { audience: o.audience ?? t.audienceDefault } : { note: o.note ?? 'Please add an example' }),
  };
}
const decideWith = (auth: Auth, versionId: string, body: object) => client.call(auth, 'post', `/api/board/library/shares/${versionId}/decide`, body);
async function decide(auth: Auth, versionId: string, decision: 'approve' | 'send_back' | 'reject', o: DecideExtra = {}) {
  return decideWith(auth, versionId, await decideBody(versionId, decision, o));
}
const statusOf = async (versionId: string) => (await db.query<{ status: string; decisions: number }>(
  `SELECT v.status, (SELECT count(*)::int FROM library_events e WHERE e.version_id = v.id AND e.kind IN ('approved', 'sent_back', 'rejected')) AS decisions
     FROM library_versions v WHERE v.id = :id`, { replacements: { id: versionId }, type: (await import('sequelize')).QueryTypes.SELECT }))[0];
const refused = (res: { status: number; body: { error_class?: string } }) => [res.status, res.body.error_class];

describeIfDb('every unsafe share in the threat list is refused before anything is saved', () => {
  let emp: { email: string; auth: Auth };
  beforeAll(async () => { emp = await employee('unsafe'); });
  const EXAMPLES = unsafeExamples(); // pure: the shared JSON file only (it.each needs a non-empty table even when skipped)

  it.each(EXAMPLES.filter(([, , boardOnly]) => !boardOnly))('%s', async (_id, unsafe) => {
    const body = { idempotencyKey: key('unsafe'), share: unsafe };
    const before = await counts();
    const res = await share(emp.auth, body);
    const parsed = schemas.ShareBody.safeParse(body);
    if (Buffer.byteLength(JSON.stringify(body)) > schemas.LIBRARY_BODY_LIMIT) expect(refused(res)).toEqual([413, 'TooLarge']);
    else if (!parsed.success) expect(refused(res)).toEqual([400, 'Invalid']);
    else {
      const s = parsed.data.share;
      expect(refused(res)).toEqual([400, 'ShareBlocked']);
      expect(res.body.findings).toEqual(checkShare({ ...s, name: s.name.trim() }).findings);
    }
    for (const secret of SECRETS) expect(JSON.stringify(res.body)).not.toContain(secret);
    expect(await counts()).toEqual(before);
  });

  it('exactly one example is blocked only by a link the board found while reading (L14, board side)', () => {
    expect(EXAMPLES.filter(([, , boardOnly]) => boardOnly).length).toBe(1);
  });

  it('the board says "clean", the server checks again (T3); 21 files; an extra property; a body over the limit (T14)', async () => {
    const before = await counts();
    const secret = SECRETS[0];
    expect(refused(await share(emp.auth, { idempotencyKey: key(), share: prompt('lie', `Use ${secret} here.`), boardCheck: { blocked: false, findings: [] } })))
      .toEqual([400, 'ShareBlocked']);
    const many = { ...prompt('many'), files: Array.from({ length: 21 }, (_, i) => ({ path: `f${i}.md`, text: 'x' })) };
    expect(refused(await share(emp.auth, { idempotencyKey: key(), share: many }))).toEqual([400, 'Invalid']);
    expect(refused(await share(emp.auth, { idempotencyKey: key(), share: prompt('extra'), surprise: true }))).toEqual([400, 'Invalid']);
    const huge = await share(emp.auth, { idempotencyKey: key(), share: prompt('huge', 'a'.repeat(schemas.LIBRARY_BODY_LIMIT + 1)) });
    expect([...refused(huge), huge.body.limit]).toEqual([413, 'TooLarge', schemas.LIBRARY_BODY_LIMIT]);
    expect(await counts()).toEqual(before);
  });

  it('an intern naming an employee-only item (T4, C5) gets the same 404 as a missing item, and nothing is saved', async () => {
    const owner = await employee('owner');
    const s = await shareOk(owner.auth, prompt(`staff ${key()}`));
    expect((await decide(who.ali, s.versionId, 'approve', { audience: 'employees' })).status).toBe(200);
    const before = await counts();
    const hidden = await share(who.ivy, { idempotencyKey: key(), itemId: s.itemId, share: prompt('update') });
    const missing = await share(who.ivy, { idempotencyKey: key(), itemId: MISSING_ID, share: prompt('update') });
    expect([hidden.status, hidden.body.error, hidden.body.error_class]).toEqual([404, missing.body.error, 'NotFound']);
    expect(await counts()).toEqual(before);
  });

  it('the gate closed (BOARD_LIBRARY_AUDIENCE=approvers): an employee is LibraryClosed, nothing is saved', async () => {
    const before = await counts();
    process.env.BOARD_LIBRARY_AUDIENCE = 'approvers';
    try {
      expect(refused(await share(emp.auth, { idempotencyKey: key(), share: prompt('closed') }))).toEqual([409, 'LibraryClosed']);
      expect(refused(await client.call(emp.auth, 'get', '/api/board/library/items'))).toEqual([409, 'LibraryClosed']);
    } finally { process.env.BOARD_LIBRARY_AUDIENCE = 'everyone'; }
    expect(await counts()).toEqual(before);
  });

  it('a missing Library index makes only the Library answer 503 (T15, C17); the board still works; startup repairs it', async () => {
    const before = await counts();
    await db.query('ALTER INDEX library_versions_submitter_key RENAME TO lb26_moved_key');
    try {
      await libraryBoot.startLibrary({ ensure: async () => undefined }); // readiness only: the real check on the real catalog
      expect(libraryBoot.libraryReady()).toBe(false);
      expect(refused(await share(emp.auth, { idempotencyKey: key(), share: prompt('notready') }))).toEqual([503, 'LibraryUnavailable']);
      expect((await client.call(emp.auth, 'get', '/api/board/me')).status).toBe(200);
    } finally {
      await db.query('ALTER INDEX lb26_moved_key RENAME TO library_versions_submitter_key');
      await libraryBoot.startLibrary();
    }
    expect(libraryBoot.libraryReady()).toBe(true);
    expect(await counts()).toEqual(before);
  });
});

describeIfDb('happy path and real decisions through the real routes', () => {
  it('an employee shares; the Library approver finds it in the queue, reads it and approves it; the employee reads it', async () => {
    const emp = await employee('happy');
    expect((await client.call(emp.auth, 'get', '/api/board/library/me')).body).toMatchObject({ role: 'employee', canUse: true });
    const label = `happy ${key()}`;
    const s = await shareOk(emp.auth, prompt(label));
    const queue = await client.call(who.ali, 'get', '/api/board/queue?shares=1');
    expect(queue.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'library', id: s.versionId })]));
    const t = await track(who.ali, s.versionId);
    expect([t.status, t.body.sha256, t.body.files]).toEqual([200, s.sha256, prompt(label).files]);
    const d = await decide(who.ali, s.versionId, 'approve', { audience: 'employees' });
    expect([d.status, d.body.status, d.body.versionNumber]).toEqual([200, 'approved', 1]);
    const read = await client.call(emp.auth, 'get', `/api/board/library/items/${s.itemId}`);
    expect([read.status, read.body.sha256, read.body.files]).toEqual([200, s.sha256, prompt(label).files]);
    const list = await client.call(emp.auth, 'get', '/api/board/library/items?type=prompt');
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(s.itemId);
  });

  it('audiences (C8): employees only is hidden from the intern like a missing id; employees and interns reaches the intern', async () => {
    const emp = await employee('aud');
    const staff = await shareOk(emp.auth, prompt(`staff ${key()}`));
    const open = await shareOk(emp.auth, prompt(`open ${key()}`));
    await decide(who.ali, staff.versionId, 'approve', { audience: 'employees' });
    await decide(who.ali, open.versionId, 'approve', { audience: 'employees_and_interns' });
    const hidden = await client.call(who.ivy, 'get', `/api/board/library/items/${staff.itemId}`);
    const missing = await client.call(who.ivy, 'get', `/api/board/library/items/${MISSING_ID}`);
    expect([hidden.status, hidden.body.error, hidden.body.error_class]).toEqual([404, missing.body.error, missing.body.error_class]);
    expect((await client.call(who.ivy, 'get', `/api/board/library/items/${open.itemId}`)).body.versionId).toBe(open.versionId);
    const ids = (await client.call(who.ivy, 'get', '/api/board/library/items?type=prompt')).body.items.map((i: { id: string }) => i.id);
    expect([ids.includes(open.itemId), ids.includes(staff.itemId)]).toEqual([true, false]);
  });

  it('send back and reject: the note reaches the sender, not Kes; an update goes live as version 2', async () => {
    const emp = await employee('notes');
    const back = await shareOk(emp.auth, prompt(`back ${key()}`));
    const no = await shareOk(emp.auth, prompt(`no ${key()}`));
    expect((await decide(who.ali, back.versionId, 'send_back', { note: 'Add an example' })).body.status).toBe('sent_back');
    expect((await decide(who.ali, no.versionId, 'reject', { note: 'Not for the Library' })).body.status).toBe('rejected');
    const mine = (await client.call(emp.auth, 'get', '/api/board/library/shares/mine')).body.shares;
    expect(mine).toEqual(expect.arrayContaining([expect.objectContaining({ id: back.versionId, reason: 'Add an example' }),
      expect.objectContaining({ id: no.versionId, reason: 'Not for the Library' })]));
    expect((await client.call(who.kes, 'get', '/api/board/library/shares/mine')).body.shares).toEqual([]);
    const v1Label = `v1 ${key()}`;
    const v1 = await shareOk(emp.auth, prompt(v1Label));
    await decide(who.ali, v1.versionId, 'approve', { audience: 'employees' });
    const other = await employee('update');
    const v2 = await shareOk(other.auth, prompt(v1Label, 'v2 text'), v1.itemId); // an update keeps its item's name (G3)
    const t = await track(who.ali, v2.versionId);
    expect([t.body.update, t.body.expectedLiveVersionId]).toEqual([true, v1.versionId]);
    expect((await decide(who.ali, v2.versionId, 'approve')).body).toMatchObject({ versionNumber: 2, liveVersionId: v2.versionId });
  });

  it('refused decisions change nothing: OwnShare, NotAllowed (Kes, an employee, an intern), ContentChanged, LiveVersionChanged', async () => {
    const mine = await shareOk(who.ali, prompt(`ali ${key()}`));
    for (const d of ['approve', 'send_back', 'reject'] as const) expect(refused(await decide(who.ali, mine.versionId, d))).toEqual([409, 'OwnShare']);
    const emp = await employee('refuse');
    const s = await shareOk(emp.auth, prompt(`refuse ${key()}`));
    for (const auth of [who.kes, emp.auth, who.ivy]) expect(refused(await decide(auth, s.versionId, 'approve'))).toEqual([409, 'NotAllowed']);
    const hidden = await track(who.kes, s.versionId);
    const missing = await track(who.ali, MISSING_ID);
    expect([hidden.status, hidden.body.error, hidden.body.error_class]).toEqual([404, missing.body.error, missing.body.error_class]);
    expect(refused(await decide(who.ali, s.versionId, 'approve', { sha256: 'f'.repeat(64) }))).toEqual([409, 'ContentChanged']);
    expect(refused(await decide(who.ali, s.versionId, 'approve', { expectedLiveVersionId: MISSING_ID }))).toEqual([409, 'LiveVersionChanged']);
    expect(await statusOf(s.versionId)).toEqual({ status: 'submitted', decisions: 0 });
    expect(await statusOf(mine.versionId)).toEqual({ status: 'submitted', decisions: 0 });
  });

  it('IdentityUnclear (C15): a lead deleted after the share refuses every decision and changes nothing', async () => {
    const a = await employee('unclear');
    const b = `lead.${people}.${Date.now() % 100000}@unsafe.test`;
    const lead = await seed.lead(b);
    await seed.identityLink(await seed.identity(a.email), 'lead', String(lead), null);
    const s = await shareOk(a.auth, prompt(`unclear ${key()}`));
    await seed.deleteLead(lead);
    for (const d of ['approve', 'send_back', 'reject'] as const) expect(refused(await decide(who.ali, s.versionId, d))).toEqual([409, 'IdentityUnclear']);
    expect(await statusOf(s.versionId)).toEqual({ status: 'submitted', decisions: 0 });
  });
});

describeIfDb('the database goes offline part way through', () => {
  it('a share: its connection is terminated while it waits for the person\'s lock; nothing is saved; the retry saves once', async () => {
    const emp = await employee('offline');
    const body = { idempotencyKey: key('off'), share: prompt(`offline ${key()}`) };
    const before = await counts();
    const { res, terminated } = await offlinePartway(String(process.env.DATABASE_URL), 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`library_submit:${emp.email}`], () => share(emp.auth, body));
    expect(terminated).toBe(true);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(['LibraryBusy', 'LibraryFailed']).toContain(res.body.error_class);
    expect(await counts()).toEqual(before);
    expect(ps.takeSqlErrors().map((e) => e.code)).toContain('57P01'); // caused on purpose: the terminated connection
    expect((await share(emp.auth, body)).status).toBe(201);
    expect((await share(emp.auth, body)).body.replayed).toBe(true);
    expect((await counts()).library_versions).toBe(before.library_versions + 1);
  });

  it('a decision: its connection is terminated while it waits for the item lock; nothing changes; the retry decides once', async () => {
    const emp = await employee('offdecide');
    const s = await shareOk(emp.auth, prompt(`offdecide ${key()}`));
    const decisionKey = key('offd');
    const { res, terminated } = await offlinePartway(String(process.env.DATABASE_URL), 'SELECT id FROM library_items WHERE id = $1 FOR UPDATE',
      [s.itemId], () => decide(who.ali, s.versionId, 'approve', { decisionKey }));
    expect(terminated).toBe(true);
    expect([res.status >= 500, ['LibraryBusy', 'LibraryFailed'].includes(res.body.error_class)]).toEqual([true, true]);
    expect(await statusOf(s.versionId)).toEqual({ status: 'submitted', decisions: 0 });
    expect(ps.takeSqlErrors().map((e) => e.code)).toContain('57P01');
    expect((await decide(who.ali, s.versionId, 'approve', { decisionKey })).body).toMatchObject({ status: 'approved', replayed: false });
    expect(await statusOf(s.versionId)).toEqual({ status: 'approved', decisions: 1 });
  });
});

describeIfDb('boundaries: the largest allowed share, and many requests at once', () => {
  it('a skill at every limit is saved, approved and read back byte for byte; one more byte, field byte or file is refused', async () => {
    const emp = await employee('largest');
    const big = largestSkill(`largest${people}`);
    const s = await shareOk(emp.auth, big);
    expect((await decide(who.ali, s.versionId, 'approve', { audience: 'employees' })).status).toBe(200);
    const read = await client.call(emp.auth, 'get', `/api/board/library/items/${s.itemId}`);
    expect([read.status, read.body.files, read.body.fields]).toEqual([200, [...big.files].sort((x, y) => (x.path < y.path ? -1 : 1)), big.fields]);
    const before = await counts();
    const over = await share(emp.auth, { idempotencyKey: key(), share: largestSkill('over', 1) });
    expect([...refused(over), over.body.findings]).toEqual([400, 'ShareBlocked', [{ file: '', line: 0, rule: 'too_large', level: 'block' }]]);
    const field = largestSkill('field');
    field.fields.example = field.fields.example.slice(0, -1) + 'é'; // the same 16384 characters, 16385 bytes
    expect((await share(emp.auth, { idempotencyKey: key(), share: field })).body.findings).toEqual([{ file: 'field:example', line: 0, rule: 'too_large', level: 'block' }]);
    const files = largestSkill('files');
    files.files.push({ path: 'part-20.md', text: 'x' });
    expect(refused(await share(emp.auth, { idempotencyKey: key(), share: files }))).toEqual([400, 'Invalid']);
    expect(await counts()).toEqual(before);
  });

  it('six shares from one person at once: five saved, one DailyLimit; one key twice at once: one row', async () => {
    const emp = await employee('six');
    const six = await Promise.all(Array.from({ length: 6 }, (_, i) => share(emp.auth, { idempotencyKey: key(`six${i}`), share: prompt(`six ${i} ${key()}`) })));
    expect(six.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 429]);
    expect(six.find((r) => r.status === 429)?.body.error_class).toBe('DailyLimit');
    const mine = (await client.call(emp.auth, 'get', '/api/board/library/shares/mine')).body.shares;
    expect(mine).toHaveLength(5);
    const other = await employee('twice');
    const body = { idempotencyKey: key('twice'), share: prompt(`twice ${key()}`) };
    const both = await Promise.all([share(other.auth, body), share(other.auth, body)]);
    expect(both.map((r) => [r.status, r.body.replayed]).sort()).toEqual([[200, true], [201, false]]);
    expect(new Set(both.map((r) => r.body.versionId)).size).toBe(1);
  });

  it('approve and reject at once: one decision; twenty reads at once: identical answers', async () => {
    const emp = await employee('race');
    const s = await shareOk(emp.auth, prompt(`race ${key()}`));
    const t = (await track(who.ali, s.versionId)).body;
    const both = await Promise.all([decide(who.ali, s.versionId, 'approve', { sha256: t.sha256, audience: 'employees' }),
      decide(who.ali, s.versionId, 'reject', { sha256: t.sha256 })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.body.error_class).toBe('NotWaiting');
    expect((await statusOf(s.versionId)).decisions).toBe(1);
    const reads = await Promise.all(Array.from({ length: 20 }, () => client.call(emp.auth, 'get', `/api/board/library/items/${s.itemId}`)));
    const winner = (await statusOf(s.versionId)).status === 'approved' ? 200 : 404;
    expect(new Set(reads.map((r) => JSON.stringify([r.status, r.body.versionId ?? r.body.error_class]))).size).toBe(1);
    expect(reads[0].status).toBe(winner);
  });
});

describeIfDb('replaying every write creates no duplicates', () => {
  it('share, withdraw, approve, send back and reject, each sent twice: the second is a replay and adds no row', async () => {
    const emp = await employee('replay');
    const body = { idempotencyKey: key('rep'), share: prompt(`replay ${key()}`) };
    const first = await share(emp.auth, body);
    const out = await Promise.all(['approve', 'send_back', 'reject'].map(async () => shareOk(emp.auth, prompt(`rep ${key()}`))));
    const taken = await shareOk(emp.auth, prompt(`withdraw ${key()}`));
    const keys = ['approve', 'send_back', 'reject'].map(() => key('dk'));
    // A retry after a lost response resends the SAME body. Re-reading the tracker after an approve would change
    // expectedLiveVersionId (the version is now live), which is a different decision, so it is refused as IdempotencyConflict.
    const bodies = await Promise.all((['approve', 'send_back', 'reject'] as const).map((d, i) => decideBody(out[i].versionId, d, { decisionKey: keys[i] })));
    const decided = await Promise.all(bodies.map((b, i) => decideWith(who.ali, out[i].versionId, b)));
    const withdrawn = await client.call(emp.auth, 'post', `/api/board/library/shares/${taken.versionId}/withdraw`);
    expect([first.status, ...decided.map((r) => r.status), withdrawn.status, withdrawn.body.replayed]).toEqual([201, 200, 200, 200, 200, false]);
    const before = await counts();
    const again = await share(emp.auth, body);
    expect([again.status, again.body.replayed, again.body.versionId]).toEqual([200, true, first.body.versionId]);
    const redecided = await Promise.all(bodies.map((b, i) => decideWith(who.ali, out[i].versionId, b)));
    expect(redecided.map((r) => [r.status, r.body.replayed, r.body.status])).toEqual(decided.map((r) => [200, true, r.body.status]));
    expect((await client.call(emp.auth, 'post', `/api/board/library/shares/${taken.versionId}/withdraw`)).body).toMatchObject({ replayed: true });
    expect(refused(await share(emp.auth, { ...body, share: prompt('other text') }))).toEqual([409, 'IdempotencyConflict']);
    expect(await counts()).toEqual(before);
  });

  it('the sign-in code works once: a replayed verify is refused and adds no session', async () => {
    const email = `code.${++people}@unsafe.test`;
    await seed.staff(email);
    const state = 'c'.repeat(32);
    await client.call(null, 'post', '/api/board/session/start', { email, state });
    const sessions = async () => Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM board_sessions',
      { type: (await import('sequelize')).QueryTypes.SELECT }))[0].n);
    const before = await sessions();
    const verify = { email, code: mockCodes.get(email), state };
    expect((await client.call(null, 'post', '/api/board/session/verify', verify)).status).toBe(200);
    expect((await client.call(null, 'post', '/api/board/session/verify', verify)).status).toBe(401);
    expect(await sessions()).toBe(before + 1);
  });
});

describeIfDb('T16 and C10 across this whole file', () => {
  it('no Library answer after sign-in was 401 or 403, and every refusal had an error_class and a correlation id', () => {
    expect(client.seen.length).toBeGreaterThan(EXAMPLE_COUNT);
    expect(client.seen.filter((s) => s.status === 401 || s.status === 403)).toEqual([]);
    const bad = client.seen.filter((s) => s.status >= 400 && (!s.errorClass || !/^[0-9a-f-]{36}$/.test(String(s.cid))));
    expect(bad).toEqual([]);
  });
});
