/**
 * INTEGRATION TEST (LB3.4 Gate 2, CC-20261201-hn2n): the whole share, approve and browse flow, driven by the Tab Board's
 * OWN Library modules in two board profiles (an employee who shares, and the Library approver who decides), against the
 * REAL board routes (boardRoutes in Express, served on a local port, as server.ts mounts it) and the REAL sign-in (only
 * the code mail is mocked), on a REAL Postgres built by the shared D8 setup (db/__tests__/helpers/libraryPlatformSchema.ts).
 * Requires DATABASE_URL; the CI integration tier gives this file its own empty database. Never point it at a real
 * database. Every test fails if any SQL error was recorded that it did not cause on purpose (D8).
 *
 * The board modules: fixtures/board-library, byte-identical copies of the board version in SOURCE.json (1.45.0), loaded fresh into each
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
let root = '';
let emp: Profile, approver: Profile;
let empEmail = '';
let queueBefore: unknown;
let made = 0;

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
/** A saved prompt on the employee's computer. */
function savedPrompt(p: Profile, label: string, text = `Summarize ${label} in five bullets.`) {
  const key = `saved:${label}`;
  p.items.push({ key, type: 'prompt', source: 'saved', name: `Prompt ${label}`, text });
  return { key, name: `Prompt ${label}`, text };
}
const PROMPT_FIELDS = { description: 'Summarize the week', whyYouUseIt: 'Saves time every Friday' };
async function sharePrompt(p: Profile, label: string) {
  const it = savedPrompt(p, label);
  const draft = await p.share(it.key, { fields: PROMPT_FIELDS });
  expect([draft.step, draft.status]).toEqual(['sent', 'submitted']);
  const s = (await p.mine()).find((x) => x.name === it.name);
  if (!s) throw new Error(`${it.name} is not in My shares`);
  return { ...it, id: s.id };
}
const version = async (id: string) => (await db.query<{ status: string; decided_at: Date | null; decisions: number }>(
  `SELECT v.status, v.decided_at, (SELECT count(*)::int FROM library_events e WHERE e.version_id = v.id AND e.kind IN ('approved', 'sent_back', 'rejected')) AS decisions
     FROM library_versions v WHERE v.id = :id`, { replacements: { id }, type: QueryTypes.SELECT }))[0];
const queueIds = async (p: Profile) => ((await p.ent.get('/api/board/queue?shares=1')).items as Array<{ kind: string; id: string }>)
  .filter((i) => i.kind === 'library').map((i) => i.id);
async function refused(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try { await work; } catch (e) { const b = e as BoardError; return [b.errorClass, b.serverClass]; }
  throw new Error('expected the board call to be refused');
}
/** Global as the person sees it after Open (or Refresh). */
async function globalList(p: Profile) {
  await p.shares.read(true);
  await p.global.handle({ type: p.global.view().opened ? 'lgrefresh' : 'lgopen' });
  return p.global.view();
}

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
