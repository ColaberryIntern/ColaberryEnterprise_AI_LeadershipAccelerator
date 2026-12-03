/**
 * INTEGRATION TEST (LB3.4 Gate 2, CC-20261201-hn2n): the whole share, approve and browse flow, driven by the Tab Board's
 * OWN Library modules in two board profiles (an employee who shares, and the Library approver who decides), against the
 * REAL board routes (boardRoutes in Express, served on a local port, as server.ts mounts it) and the REAL sign-in (only
 * the code mail is mocked), on a REAL Postgres built by the shared D8 setup (db/__tests__/helpers/libraryPlatformSchema.ts).
 * Requires DATABASE_URL; the CI integration tier gives this file its own empty database. Never point it at a real
 * database. Every test fails if any SQL error was recorded that it did not cause on purpose (D8).
 *
 * The board modules: fixtures/board-library, byte-identical copies of the board version in SOURCE.json (1.48.0), loaded fresh into each
 * profile with a fake vscode (fixtures/boardLibraryProfiles.ts). DEVIATION from the contract, which unzips them from the
 * committed intern download: that download no longer carries the Library page (Ali, 2026-12-02, full build only until
 * LB4 passes). Where the download does carry a module (enterprise.js, libcheck.js, librules.json), the copy must be
 * identical to it, and this file checks that.
 *
 * What it proves (plan LB3.4 "Acceptance" and "Tests"):
 *   flow         share (libshare: Share, Preview, Send for approval), the approver's queue (?shares=1), read (libreview: the
 *                tracker, C9 hash rebuilt), approve (libdecide, every part shown, audience chosen), browse Global (libglobal:
 *                the list with approvedAt, Read, Copy) for a prompt and a skill
 *   decisions    send back and reject (the note reaches the sender in My shares), Take back (withdraw); none reach Global
 *   refused      no token (the board refuses before sending, and every route answers 401); people without access: an
 *                employee and an intern cannot decide, nobody decides their own share, an intern does not see an
 *                employees-only item, and with the gate closed an employee can neither share nor load Global
 *   idempotency  a share whose answer was lost is found in My shares, not sent twice, and its replay adds no row; a decision
 *                whose answer was lost is resent with the same body and counts once; Take back twice is one; starting the
 *                board again creates no table and no row
 *   1.28.x       the queue without ?shares (what boards 1.28.4 and 1.28.5 send) is unchanged while shares wait
 * LB4.5 adds (plan LB4.5 "Acceptance" and "Tests"), through the board's whole Library controller (libwire.js):
 *   flow         two profiles: share, approve, add, edit, a second version, update (compare, confirm), restore and pull, each
 *                step a click (M0 Q2 = C), and each one repeated: no second copy, grant, decision, event or count
 *   failure      an offline board, a lost download answer, own work in the way, a pull warning after an offline restart
 *   boundary     an older view of Global (a pulled version), every person in the permission table, the gate at each value
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../db/__tests__/helpers/libraryPlatformSchema';
import type { Seed } from '../../services/library/__tests__/fixtures/peopleSeed';
import { libraryCounts } from './fixtures/libraryRouteHarness';
import { makeProfile, SOURCE, SOURCE_DIR, sourceProblems, type BoardError, type Profile } from './fixtures/boardLibraryProfiles';
import { committedDownload } from './fixtures/vsixZip';
import * as F from './fixtures/libraryFlowSteps';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryEndToEnd.integration] SKIPPED (flow): no DATABASE_URL. The flow runs on a real Postgres in CI; without one it is not evidence.');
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
let app: import('express').Express;
let server: Server;
let root = '', empEmail = '', made = 0;
let emp: Profile, approver: Profile, queueBefore: unknown;

/** A new board profile, signed in as `email`, from its own address (the sign-in limit is per address). */
async function profile(label: string, email: string): Promise<Profile> {
  const port = (server.address() as AddressInfo).port;
  const p = makeProfile(root, label, { baseUrl: `http://127.0.0.1:${port}`, ip: `10.34.${Math.floor(++made / 250)}.${made % 250}`, codes: mockCodes });
  await p.signIn(email);
  return p;
}
/**
 * A new employee with their own board profile. The server allows 5 shares per person per Central day (DailyLimit), and
 * a refused share is not a failure of the test's subject, so every test that shares gets its own sharer; the shared
 * `emp` makes 2 shares (the flow tests) and is otherwise only read.
 */
async function employee(label: string): Promise<Profile> {
  const email = `${label}.${tag()}@e2e.test`;
  await seed.staff(email);
  return profile(`employee-${label}-${made + 1}`, email);
}
/** The intern's one board profile: signed in once (the server sends at most 3 codes to one email in 10 minutes). */
let internP: Promise<Profile> | null = null;
const intern = () => (internP ??= profile('intern', B.INTERN));

if (HAS_DB) {
  beforeAll(async () => {
    process.env.TOOL_GRANT_APPROVERS = 'approver@lib.test,kes@lib.test';
    process.env.BOARD_LIBRARY_APPROVERS = 'approver@lib.test';
    process.env.BOARD_LIBRARY_AUDIENCE = 'everyone';
    // G7: the per-minute Library limit is per board session. Raised here so this flow suite never depends on a hand count
    // of its requests per session; the limit itself is proven in boardLibraryRateLimit.test.ts.
    process.env.BOARD_LIBRARY_RATE_LIMIT = '100000';
    const { setupLibraryPlatformSchema } = await import('../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    seed = await (await import('../../services/library/__tests__/fixtures/peopleSeed')).makeSeed(db);
    B = await import('../../services/library/__tests__/fixtures/boardPlatformSeed');
    await B.seedBoardPlatform(db);
    const express = (await import('express')).default;
    const { default: boardRouter } = await import('../boardRoutes');
    app = express();
    app.set('trust proxy', 1);
    app.use(express.json({ limit: '5mb' }));
    app.use(boardRouter);
    await new Promise<void>((done) => { server = app.listen(0, '127.0.0.1', () => done()); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'lb34-profiles-'));
    empEmail = `employee.${Date.now() % 100000}@e2e.test`;
    await seed.staff(empEmail);
    emp = await profile('employee', empEmail);
    approver = await profile('approver', B.APPROVER);
    queueBefore = await approver.ent.get('/api/board/queue'); // what boards 1.28.4 and 1.28.5 ask for, before any share exists
    ps.assertNoSqlErrors();
  });
  afterEach(() => { if (ps) ps.assertNoSqlErrors(); });
  afterAll(async () => {
    if (server) await new Promise((done) => server.close(done));
    if (root) fs.rmSync(root, { recursive: true, force: true });
    await closeLibraryPlatformSchema();
  });
}

// ---- Helpers ----
let n = 0;
const tag = () => `${++n}x${Date.now() % 100000}`;
// LB4.5: the LB3.4 helpers moved, unchanged, to fixtures/libraryFlowSteps.ts (this file stays under 500 lines).
const { savedPrompt, sharePrompt, queueIds, globalList, PROMPT_FIELDS } = F;
const refused = F.refusedBy, version = (id: string) => F.decisionsOf(db, id);

describe('the board modules this flow drives (no database)', () => {
  it('are byte-identical to SOURCE.json, from the same board version as the download, and identical to it where it has them', () => {
    const { files, manifest } = committedDownload();
    expect(SOURCE.boardVersion).toBe(manifest.version);
    expect(sourceProblems()).toEqual([]);
    for (const f of ['enterprise.js', 'libcheck.js', 'librules.json']) {
      const zipped = files.find((e) => e.name === `extension/${f}`);
      expect([f, zipped ? zipped.data.equals(fs.readFileSync(path.join(SOURCE_DIR, f))) : 'not in the download']).toEqual([f, true]);
    }
  });
  it('carry no personal id or address (the checkInternVsix.js patterns) and no full secret', () => {
    for (const f of Object.keys(SOURCE.files)) {
      const text = fs.readFileSync(path.join(SOURCE_DIR, f), 'utf8');
      for (const bad of [/7463955/, /17454835/, /ali\.muwwakkil@/i, /alimuwwakkil@/i, /@gmail\.com/i, /@hotmail\.com/i, /@outlook\.com/i, /ColaberryIntern\//i, /Services Upgrade/i,
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/, /\bsk-[A-Za-z0-9]{32,}\b/, /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, /\bAIza[0-9A-Za-z_-]{35}\b/]) {
        expect([f, String(bad), bad.test(text)]).toEqual([f, String(bad), false]);
      }
    }
  });
});

describeIfDb('the whole flow: share, queue, read, approve, browse Global', () => {
  it('a prompt: the employee shares it; the approver finds it, reads it and approves it; the employee browses, reads and copies it', async () => {
    await emp.shares.read(true);
    expect(emp.shares.view()).toMatchObject({ signedIn: true, open: true });
    const s = await sharePrompt(emp, `weekly ${tag()}`);
    expect(await queueIds(approver)).toContain(s.id);
    const track = await approver.review.fetch(s.id); // C9: rebuilt and hashed on the approver's board
    expect([track.kind, track.status, track.name, track.files]).toEqual(['library', 'submitted', s.name, [{ path: 'prompt.md', text: s.text }]]);
    await approver.decide(s.id, 'approve', { audience: 'employees' });
    expect(approver.ui.status.pop()).toMatch(/Decided: approve/);
    const v = await version(s.id);
    expect([v.status, v.decisions]).toEqual(['approved', 1]);
    expect(await queueIds(approver)).not.toContain(s.id);

    const g = await globalList(emp);
    const row = g.items.find((i: { versionId: string }) => i.versionId === s.id);
    expect(row).toMatchObject({ type: 'prompt', name: s.name, mine: true, audience: 'employees', approvedAt: new Date(v.decided_at as Date).toISOString() });
    await emp.global.handle({ type: 'lgread', id: row.id });
    const open = emp.global.view().open;
    expect([open.approvedAt, open.versionId, open.files[0].text, open.copy.ok]).toEqual([row.approvedAt, s.id, s.text, true]);
    await emp.global.handle({ type: 'lgcopy', id: row.id, versionId: s.id });
    expect(emp.ui.copied.pop()).toBe(s.text);
    expect((await globalList(approver)).items.map((i: { id: string }) => i.id)).toContain(row.id);
  });

  it('a skill: shared as its team- copy, approved for employees and interns, and an intern reads exactly that copy', async () => {
    const name = `notes${tag()}`;
    emp.items.push({ key: `skill:${name}`, type: 'skill', source: 'user', name, fillName: name, description: 'Turn notes into a summary',
      files: [{ path: 'SKILL.md', text: `---\nname: ${name}\ndescription: Turn meeting notes into a summary\n---\nRead the notes and write a short summary.\n` }] });
    const draft = await emp.share(`skill:${name}`, { fields: { description: 'Turn notes into a summary', howToUse: 'Paste the notes', example: 'Monday stand-up notes', whyYouUseIt: 'Saves an hour' } });
    expect([draft.step, draft.status]).toEqual(['sent', 'submitted']);
    const s = (await emp.mine()).find((x) => x.name === `team-${name}`)!;
    await approver.decide(s.id, 'approve', { audience: 'employees_and_interns' });
    expect((await version(s.id)).status).toBe('approved');
    const ivy = await intern();
    const g = await globalList(ivy);
    const row = g.items.find((i: { versionId: string }) => i.versionId === s.id);
    expect(row).toMatchObject({ type: 'skill', name: `team-${name}`, mine: false, audience: 'employees_and_interns' });
    expect(row.approvedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    await ivy.global.handle({ type: 'lgread', id: row.id });
    const text = ivy.global.view().open.files.find((f: { path: string }) => f.path === 'SKILL.md').text;
    expect(text).toBe(`---\nname: team-${name}\ndescription: Turn meeting notes into a summary\ndisable-model-invocation: true\n---\nRead the notes and write a short summary.\n`);
  });
});

describeIfDb('send back, reject and withdraw', () => {
  it('the sender reads the note in My shares; a withdrawn share leaves the queue; none of them reaches Global', async () => {
    const emp = await employee('notes');
    const back = await sharePrompt(emp, `back ${tag()}`), no = await sharePrompt(emp, `no ${tag()}`), taken = await sharePrompt(emp, `taken ${tag()}`);
    expect(await queueIds(approver)).toEqual(expect.arrayContaining([back.id, no.id, taken.id]));
    await approver.decide(back.id, 'send_back', { note: 'Add an example of the output' });
    await approver.decide(no.id, 'reject', { note: 'Not for the Library' });
    await emp.shares.handle({ type: 'lswithdraw', id: taken.id });
    const mine = await emp.mine();
    expect([back, no, taken].map((x) => mine.find((m) => m.id === x.id)).map((m) => [m!.status, m!.reason])).toEqual([
      ['sent_back', 'Add an example of the output'], ['rejected', 'Not for the Library'], ['withdrawn', null]]);
    const q = await queueIds(approver);
    expect([back.id, no.id, taken.id].filter((id) => q.includes(id))).toEqual([]);
    const ids = (await globalList(emp)).items.map((i: { versionId: string }) => i.versionId);
    expect([back.id, no.id, taken.id].filter((id) => ids.includes(id))).toEqual([]);
  });
});

describeIfDb('refused: no token, and people without access', () => {
  it('no token: the board refuses before sending, and every Library route and the queue answer 401', async () => {
    const nobody = makeProfile(root, 'nobody', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ip: '10.34.250.1', codes: mockCodes });
    expect(await refused(nobody.ent.get('/api/board/library/me'))).toEqual(['AuthError', undefined]);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [m, p] of [['get', '/api/board/library/me'], ['get', '/api/board/library/items'], ['get', `/api/board/library/items/${id}`], ['get', '/api/board/library/shares/mine'],
      ['post', '/api/board/library/shares'], ['post', `/api/board/library/shares/${id}/decide`], ['post', `/api/board/library/shares/${id}/withdraw`],
      ['get', `/api/board/track/library/${id}`], ['get', '/api/board/queue?shares=1'], ['get', '/api/board/queue']] as const) {
      const r = m === 'post' ? await request(app).post(p).send({}) : await request(app).get(p);
      expect([m, p, r.status]).toEqual([m, p, 401]);
    }
  });

  it('nobody decides their own share; another employee and an intern cannot decide; nothing changes', async () => {
    const emp = await employee('refuse');
    const s = await sharePrompt(emp, `refuse ${tag()}`); // first, so the approver's queue has a share and libreview reads My shares
    const own = await sharePrompt(approver, `own ${tag()}`);
    await approver.decide(own.id, 'approve', { audience: 'employees' }); // libreview: the approver's own share sends nothing
    expect(approver.ui.warnings.pop()).toMatch(/You shared this/);
    const bodyFor = async (id: string) => {
      const t = await approver.review.fetch(id);
      return { decision: 'approve', decisionKey: `lb34-refuse-${tag()}`, sha256: t.sha256, expectedLiveVersionId: t.expectedLiveVersionId, audience: 'employees' };
    };
    expect(await refused(approver.ent.post(`/api/board/library/shares/${own.id}/decide`, await bodyFor(own.id)))).toEqual(['ValidationError', 'OwnShare']);
    const other = await employee('other'), ivy = await intern();
    const body = await bodyFor(s.id);
    for (const who of [other, ivy]) {
      expect([who.label, ...(await refused(who.ent.post(`/api/board/library/shares/${s.id}/decide`, body)))]).toEqual([who.label, 'ValidationError', 'NotAllowed']);
      // The tracker hides a share from anyone but the Library approver, like a missing id (C18); libreview shows nothing.
      expect([who.label, ...(await refused(who.review.fetch(s.id)))]).toEqual([who.label, 'ValidationError', 'NotFound']);
    }
    expect([await version(own.id), await version(s.id)].map((v) => [v.status, v.decisions])).toEqual([['submitted', 0], ['submitted', 0]]);
  });

  it('an intern does not see an employees-only item; with the gate closed an employee can neither share nor load Global', async () => {
    const emp = await employee('gate');
    const staff = await sharePrompt(emp, `staff ${tag()}`);
    await approver.decide(staff.id, 'approve', { audience: 'employees' });
    const ivy = await intern();
    expect((await globalList(ivy)).items.map((i: { versionId: string }) => i.versionId)).not.toContain(staff.id);
    const before = await libraryCounts(db);
    process.env.BOARD_LIBRARY_AUDIENCE = 'approvers';
    try {
      const it = savedPrompt(emp, `closed ${tag()}`);
      await emp.shares.read(true);
      expect(emp.shares.view().open).toBe(false);
      await emp.shares.handle({ type: 'lshare', key: it.key });
      expect(emp.shares.view().draft?.title).not.toBe(it.name); // Share does nothing for a person the Library is closed to
      expect(await refused(emp.ent.get('/api/board/library/items'))).toEqual(['ValidationError', 'LibraryClosed']);
      const g = await globalList(emp);
      expect([g.allowed, g.items]).toEqual([false, null]);
    } finally { process.env.BOARD_LIBRARY_AUDIENCE = 'everyone'; }
    expect(await libraryCounts(db)).toEqual(before);
  });
});

describeIfDb('idempotency: lost answers, replays and a second start add nothing', () => {
  it('a share whose answer is lost is found in My shares, not sent twice; replaying its key adds no row', async () => {
    const emp = await employee('lost');
    const before = await libraryCounts(db);
    const it = savedPrompt(emp, `lost ${tag()}`);
    emp.loseNextAnswer('POST', /^\/api\/board\/library\/shares$/);
    const draft = await emp.share(it.key, { fields: PROMPT_FIELDS });
    expect([draft.step, draft.status]).toEqual(['sent', 'submitted']); // the board looked it up instead of sending again
    expect(emp.shares.view().pending).toEqual([]);
    expect((await libraryCounts(db)).library_versions).toBe(before.library_versions + 1);
    const sent = emp.keys[emp.keys.length - 1];
    const after = await libraryCounts(db);
    const again = await emp.ent.post('/api/board/library/shares', { idempotencyKey: sent,
      share: { type: 'prompt', name: it.name, fields: PROMPT_FIELDS, files: [{ path: 'prompt.md', text: it.text }] } });
    expect(again.replayed).toBe(true);
    expect(await libraryCounts(db)).toEqual(after);
  });

  it('a decision whose answer is lost is resent with the same body and counts once; Take back twice is one', async () => {
    const emp = await employee('lostdecide');
    const s = await sharePrompt(emp, `lostdecide ${tag()}`);
    approver.loseNextAnswer('POST', /\/decide$/);
    await approver.decide(s.id, 'approve', { audience: 'employees' });
    expect(approver.ui.warnings.pop()).toMatch(/No answer/);
    expect([(await version(s.id)).status, (await version(s.id)).decisions]).toEqual(['approved', 1]); // it did land
    const before = await libraryCounts(db);
    await approver.retryDecision(s.id);
    expect(approver.ui.status.pop()).toMatch(/Already decided/);
    expect([(await version(s.id)).decisions, await libraryCounts(db)]).toEqual([1, before]);

    const w = await sharePrompt(emp, `twice ${tag()}`);
    await emp.shares.handle({ type: 'lswithdraw', id: w.id });
    const once = await libraryCounts(db);
    await emp.shares.handle({ type: 'lswithdraw', id: w.id }); // no longer waiting: the board sends nothing
    expect((await emp.ent.post(`/api/board/library/shares/${w.id}/withdraw`, {})).replayed).toBe(true);
    expect(await libraryCounts(db)).toEqual(once);
  });

  it('starting the board again creates no table and no row, and records no SQL error', async () => {
    const snapshot = async () => ({ ...(await libraryCounts(db)), tables: (await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'", { type: QueryTypes.SELECT }))[0].n,
    sessions: (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM board_sessions', { type: QueryTypes.SELECT }))[0].n });
    const before = await snapshot();
    const { startBoard } = await import('../../boot/boardBoot');
    await startBoard();
    await startBoard();
    expect(ps.takeSqlErrors()).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect((await emp.ent.get('/api/board/library/me')).canUse).toBe(true);
  });
});

describeIfDb('boards 1.28.4 and 1.28.5: the queue without ?shares is unchanged', () => {
  it('while shares wait, the queue they ask for is the one they got before any share existed, and /me still answers', async () => {
    const emp = await employee('waiting');
    // hoursWaiting is the only value that moves with the clock between the two reads (minutes apart), so the comparison
    // with the first read leaves it out; the read just before this share is compared whole.
    const still = (q: { items: Array<Record<string, unknown>> }) => ({ ...q, items: q.items.map(({ hoursWaiting: _h, ...rest }) => rest) });
    const justBefore = await approver.ent.get('/api/board/queue');
    const s = await sharePrompt(emp, `waiting ${tag()}`);
    expect(await queueIds(approver)).toContain(s.id);
    const q = await approver.ent.get('/api/board/queue');
    expect(q).toEqual(justBefore);
    expect(still(q)).toEqual(still(queueBefore as typeof q));
    expect(JSON.stringify(q)).not.toContain(s.id);
    expect((q.items as Array<{ kind: string }>).some((i) => i.kind === 'library')).toBe(false);
    for (const p of [emp, approver]) expect((await p.ent.get('/api/board/me')).known).toBe(true);
  });
});

// ---- LB4.5: the rest of the flow, on two profiles (the author's and the person who adds), each step then repeated ----
describeIfDb('add, edit, update, restore and pull, from start to finish (M0 Q2 = C: every step is a click)', () => {
  it('two profiles: share, approve, add, edit, update, restore and pull; repeating each step adds no copy, decision or count', async () => {
    const amy = await employee('author'), ben = await employee('adder'), name = `flow${tag()}`, team = `team-${name}`;
    const file = F.skillPath(ben, team), lib = ben.lib();
    // share and approve
    const v1 = await F.shareSkill(amy, name, 'Read the notes and write a short summary.\n');
    await approver.decide(v1, 'approve', { audience: 'employees' });
    // add: the exact approved text lands in one new folder; the grant and the install report are saved
    const row = await F.add(ben, v1);
    expect(lib.view().add).toMatchObject({ problem: '', notice: expect.stringContaining(`"${team}" is in your skills folder`) });
    await ben.lib().tick();
    await lib.handle({ type: 'lgread', id: row.id });
    const v1Text = lib.view().global.open.files.find((f: { path: string }) => f.path === 'SKILL.md').text;
    expect([F.read(file), F.skillFolders(ben), await F.installsOf(db, row.id)]).toEqual([v1Text, [team], [v1]]);
    let fixed = await F.state(db);
    await F.add(ben, v1); // Add again: no second copy, the same grant row, nothing new
    await ben.lib().tick();
    expect([lib.view().add.problem, F.skillFolders(ben), await F.state(db)]).toEqual([expect.stringContaining('already in your skills folder'), [team], fixed]);
    // edit on Ben's computer, then a second version from Amy
    const edited = v1Text + 'My own line.\n';
    fs.writeFileSync(file, edited);
    const v2 = await F.shareSkill(amy, name, 'Read the notes and write a three-line summary.\n');
    await approver.decide(v2, 'approve', { audience: 'employees' });
    expect([(await F.versionOf(db, v2)).live, (await F.versionOf(db, v1)).status]).toEqual([v2, 'approved']);
    // update: offered at the next check, compared three ways (his copy was changed), then updated after a confirmation
    await ben.lib().tick();
    const up = () => lib.view().add.updates.items[row.id];
    expect(up().offer).toMatchObject({ versionId: v2, versionNumber: 2, older: false });
    await lib.handle({ type: 'lupcompare', id: row.id });
    expect(up().compare).toMatchObject({ versionId: v2, changed: true, complete: true });
    await lib.handle({ type: 'lupdo', id: row.id, versionId: v2 });
    expect([up().problem, up().notice]).toEqual(['', expect.stringMatching(/^Updated to version 2\. The copy that was there is in backups: /)]);
    expect(ben.confirms.pop()).toMatch(/You changed ".*"\. Update it anyway\?/);
    await ben.lib().tick();
    const v2Text = F.read(file);
    expect([v2Text === edited, v2Text?.includes('three-line summary'), await F.installsOf(db, row.id)]).toEqual([false, true, [v2]]);
    fixed = await F.state(db);
    await lib.handle({ type: 'lupdo', id: row.id, versionId: v2 }); // Update again: refused, nothing changes
    await ben.lib().tick();
    expect([up().problem, F.read(file), await F.state(db)]).toEqual([expect.stringContaining('Press Compare first'), v2Text, fixed]);
    // restore: his changed copy comes back; version 2 goes to backups
    const bid = up().restore.bid;
    expect(up().restore.label).toMatch(/^your changed copy, kept /);
    await lib.handle({ type: 'luprestore', id: row.id, bid });
    await ben.lib().tick();
    expect([F.read(file), await F.installsOf(db, row.id)]).toEqual([edited, [v1]]); // an edited copy still counts as its version (D11)
    fixed = await F.state(db);
    await lib.handle({ type: 'luprestore', id: row.id, bid }); // the same Restore again
    await ben.lib().tick();
    expect([up().notice, F.read(file), F.skillFolders(ben), await F.state(db)]).toEqual([expect.stringContaining('already back'), edited, [team], fixed]);
    // pull: the approver pulls version 2 with a reason; version 1 is live again; Ben's copy is untouched and warned
    const pullBy = approver.lib();
    await F.openGlobal(approver);
    await pullBy.handle({ type: 'lgread', id: row.id });
    await pullBy.handle({ type: 'lgpull', id: row.id, versionId: v2, reason: 'The three-line summary drops decisions' });
    expect(approver.confirms.pop()).toMatch(/^Pull version 2 of ".*" from Global\?/);
    expect(pullBy.view().global.notice).toBe('Pulled version 2. Version 1 is the one in Global now.');
    expect([await F.versionOf(db, v2), (await F.versionOf(db, v1)).status]).toEqual([expect.objectContaining({ status: 'pulled', live: v1 }), 'approved']);
    await ben.lib().tick();
    const warned = lib.view().add.pulls.warnings;
    expect([warned.length, warned[0].itemId, F.read(file)]).toEqual([1, row.id, edited]);
    expect((await F.openGlobal(ben)).items.find((i: { id: string }) => i.id === row.id)).toMatchObject({ versionId: v1, usedBy: 1 });
    fixed = await F.state(db);
    await pullBy.handle({ type: 'lgpull', id: row.id, versionId: v2, reason: 'The three-line summary drops decisions' }); // Pull again
    expect(pullBy.view().global.open.pull.problem).toMatch(/not the one you chose\. Nothing was sent/); // version 1 is open now
    const sha = (await F.versionOf(db, v2)).sha256; // and the server refuses a second pull sent anyway, writing nothing
    expect(await F.refusedBy(approver.ent.post(`/api/board/library/versions/${v2}/pull`, { pullKey: `lb45-again-${tag()}`, sha256: sha, reason: 'Again' })))
      .toEqual(['ValidationError', 'NotPullable']);
    await ben.lib().tick();
    expect([await F.state(db), (await F.versionOf(db, v1)).live]).toEqual([fixed, v1]);
  });
});

describeIfDb('failure and boundary: an offline board, a failed install, a lost answer and an older view change nothing', () => {
  it('offline writes nothing; a lost download answer then Add gives one copy; own work in the way is kept; a pull warning survives a restart offline', async () => {
    const amy = await employee('fauthor'), cara = await employee('offline'), dana = await employee('ownwork');
    const name = `fail${tag()}`, team = `team-${name}`;
    const v1 = await F.shareSkill(amy, name, 'Write the summary.\n');
    await approver.decide(v1, 'approve', { audience: 'employees' });
    const row = (await F.openGlobal(cara)).items.find((i: { versionId: string }) => i.versionId === v1);
    const before = await F.state(db);
    cara.setOffline(true); // offline board: Add says why, writes no file and saves nothing on the server
    await cara.lib().handle({ type: 'lgadd', id: row.id, versionId: v1 });
    expect([cara.lib().view().add.problem, F.skillFolders(cara), await F.state(db)]).toEqual([expect.stringContaining('could not be reached. Nothing was written'), [], before]);
    cara.setOffline(false); cara.loseNextAnswer('POST', /\/installs\/download$/); // the server saves the grant, the board never sees the answer
    await cara.lib().handle({ type: 'lgadd', id: row.id, versionId: v1 });
    expect([F.skillFolders(cara), (await F.state(db)).library_grants]).toEqual([[], before.library_grants + 1]);
    await F.add(cara, v1); // Add again: one copy, and the same grant row
    await cara.lib().tick();
    expect([F.skillFolders(cara), (await F.state(db)).library_grants, await F.installsOf(db, row.id)]).toEqual([[team], before.library_grants + 1, [v1]]);
    // a failed install: Dana's own work already has the name; Add offers choices and leaves her folder exactly as it was
    const own = path.join(dana.home, 'skills', team, 'SKILL.md'), mine = '---\nname: mine\ndescription: my own work\n---\nMine.\n';
    fs.mkdirSync(path.dirname(own), { recursive: true }); fs.writeFileSync(own, mine);
    await F.add(dana, v1);
    expect([dana.lib().view().add.pending, F.read(own), await F.installsOf(db, row.id)]).toEqual([expect.objectContaining({ id: row.id, name: team }), mine, [v1]]);
    // the approver pulls version 1 (no earlier version: nothing of the item is live); Cara's board learns it at its check
    await F.openGlobal(approver);
    await approver.lib().handle({ type: 'lgread', id: row.id });
    await approver.lib().handle({ type: 'lgpull', id: row.id, versionId: v1, reason: 'Wrong steps' });
    expect([approver.lib().view().global.notice, (await F.versionOf(db, v1)).live]).toEqual(['Pulled version 1. There is no earlier approved version, so nothing of this item is in Global now.', null]);
    await cara.lib().tick();
    expect(cara.lib().view().add.pulls.warnings.map((w: { itemId: string }) => w.itemId)).toEqual([row.id]);
    cara.setOffline(true); // a restart while offline: the warning is read from this computer, with no network
    expect(cara.lib(true).view().add.pulls.warnings.map((w: { itemId: string }) => w.itemId)).toEqual([row.id]);
    // an older view: Dana's page still shows version 1; Add now is refused by the server and writes nothing
    cara.setOffline(false); const was = await F.state(db);
    await dana.lib().handle({ type: 'lgadd', id: row.id, versionId: v1 });
    expect([dana.lib().view().add.problem, F.read(own), await F.state(db)]).toEqual([expect.stringContaining('no longer in Global'), mine, was]);
  });
});

describeIfDb('every kind of person in the permission table, through the board and the real routes', () => {
  it('who sees, adds and pulls each audience; the gate; pull status for items already downloaded; an unknown email cannot sign in', async () => {
    const author = await employee('permauthor'), emp = await employee('perm'), ivy = await intern();
    const E = await F.shareSkill(author, `staff${tag()}`, 'For staff.\n'), EI = await F.shareSkill(author, `all${tag()}`, 'For everyone.\n');
    await approver.decide(E, 'approve', { audience: 'employees' });
    await approver.decide(EI, 'approve', { audience: 'employees_and_interns' });
    const special = async (label: string, make: (email: string) => Promise<void>) => { const e = `${label}.${tag()}@e2e.test`; await make(e); return profile(label, e); };
    const mgmtIntern = await special('mgmtintern', async (e) => { await seed.application(await seed.staff(e), 'accepted'); });
    const unclear = await special('unclear', async (e) => { await seed.staff(e); const lead = await seed.lead(e); await seed.enrollment(e, { lead_id: lead }); await seed.deleteLead(lead); });
    const kes = await profile('kes', B.KES);
    const [iE, iEI] = [(await F.versionOf(db, E)).item, (await F.versionOf(db, EI)).item];
    const sees = async (p: Profile) => ((await p.ent.get('/api/board/library/items')).items as Array<{ versionId: string }>).map((i) => i.versionId).filter((v) => v === E || v === EI).sort();
    const device = (p: Profile) => `perm-${p.label}-device-01`; // 16 to 64 letters, digits, - or _
    const dl = async (p: Profile, itemId: string, versionId: string) => {
      try { await p.ent.post('/api/board/library/installs/download', { itemId, versionId, deviceId: device(p) }); return 'added'; } catch (e) { return (e as BoardError).serverClass; }
    };
    const pull = (p: Profile, v: string) => F.refusedBy(p.ent.post(`/api/board/library/versions/${v}/pull`, { pullKey: `lb45-perm-${tag()}`, sha256: 'a'.repeat(64), reason: 'test' }));
    const table: Array<[Profile, string[], string, string]> = [
      [approver, [E, EI].sort(), 'added', 'added'], [kes, [E, EI].sort(), 'added', 'added'], [emp, [E, EI].sort(), 'added', 'added'],
      [ivy, [EI], 'NotFound', 'added'], [mgmtIntern, [EI], 'NotFound', 'added'], [unclear, [EI], 'NotFound', 'added']];
    for (const [p, seen, addE, addEI] of table) {
      expect([p.label, await sees(p), await dl(p, iE, E), await dl(p, iEI, EI)]).toEqual([p.label, seen, addE, addEI]);
      if (p !== approver) expect([p.label, ...(await pull(p, E))]).toEqual([p.label, 'ValidationError', 'NotAllowed']);
    }
    // The gate: employees (an intern is refused), then approvers (only the two board approvers pass); pull status needs sign-in only.
    process.env.BOARD_LIBRARY_AUDIENCE = 'employees';
    try {
      expect([await F.refusedBy(ivy.ent.get('/api/board/library/items')), (await sees(emp)).length]).toEqual([['ValidationError', 'LibraryClosed'], 2]);
      process.env.BOARD_LIBRARY_AUDIENCE = 'approvers';
      expect([await F.refusedBy(emp.ent.get('/api/board/library/items')), await dl(emp, iEI, EI), (await sees(kes)).length, (await sees(approver)).length])
        .toEqual([['ValidationError', 'LibraryClosed'], 'LibraryClosed', 2, 2]);
      for (const p of [emp, ivy]) {
        const st = await p.ent.get(`/api/board/library/installs/status?device=${device(p)}&versions=${EI}`);
        expect([p.label, st.versions]).toEqual([p.label, { [EI]: 'not_pulled' }]);
      }
    } finally { process.env.BOARD_LIBRARY_AUDIENCE = 'everyone'; }
    // Only the Library approver pulls; afterwards a person who downloaded it learns it was pulled, never its content.
    const sha = (await F.versionOf(db, E)).sha256;
    expect((await approver.ent.post(`/api/board/library/versions/${E}/pull`, { pullKey: `lb45-perm-${tag()}`, sha256: sha, reason: 'test' })).outcome).toBe('no_earlier');
    const st = await emp.ent.get(`/api/board/library/installs/status?device=${device(emp)}&versions=${E}`);
    expect([st.versions, JSON.stringify(st).includes('For staff')]).toEqual([{ [E]: 'pulled' }, false]);
    // An unknown email: the sign-in sends no code, so the board never gets a token.
    const stranger = makeProfile(root, 'stranger', { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ip: '10.34.251.1', codes: mockCodes });
    await expect(stranger.signIn(`nobody.${tag()}@e2e.test`)).rejects.toThrow(/no sign-in code was mailed/);
    expect(await F.refusedBy(stranger.ent.get('/api/board/library/me'))).toEqual(['AuthError', undefined]);
  });
});
