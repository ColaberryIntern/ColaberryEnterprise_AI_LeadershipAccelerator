/**
 * INTEGRATION TEST (LB4.5, CC-20261201-hn2n): the rollback in the execution contract ("Rollback" under "How the difficult
 * tests run", D9). Rolling back this release means reverting the Library PR on main and deploying the result: the BASE
 * commit's code then runs on a database that already holds the Library's tables and rows. This proves that code still
 * starts, still asks for a sign-in, still loads the queue, and leaves every Library row exactly as it was.
 *
 * Requires DATABASE_URL; the CI integration tier (scripts/ci/runIntegrationSuites.js) gives this file its own EMPTY database.
 * Never point it at a real database: it refuses any database whose name does not start with `test`.
 *
 * The base commit: LIBRARY_ROLLBACK_BASE, else BASE_COMMIT below, which is `git merge-base origin/main HEAD` of the Library
 * branch at LB4.5 (2026-12-03). D9 says to compare the run's base (97fdad7a2) with current main and use the newer commit when
 * board code changed; main had moved on (its board queue reads gov tables 97fdad7a2 does not have), so the merge-base is the
 * commit a revert would really go back to. POST.1 records the actual rollback target and any difference from this one.
 *
 * Steps:
 *   1  the shared D8 setup (db/__tests__/helpers/libraryPlatformSchema.ts): every platform table, then THIS branch's
 *      startBoard(), so the Library's tables exist as they would in production after the deploy
 *   2  Library rows in all five tables, written by this branch's own services: shares (waiting, approved, a second version
 *      that is then pulled, so the first is live again), a download (grant) and an install report (install + events)
 *   3  the base commit's backend/src is extracted with `git archive` into a temporary folder INSIDE backend/, so it uses the
 *      same node_modules. If the commit is not in this clone (CI checks out one commit), `git fetch --depth=1 origin <sha>`
 *      gets it first; a fetch that fails fails the test. A full clone that already has it is never made shallow.
 *   4  a CHILD process (fixtures/libraryRollbackChild.js, copied beside the extracted src and run with ts-node
 *      transpile-only) runs the base's startBoard() twice, mounts the base's boardRoutes on a local port, and checks
 *      sign-in is required, a real sign-in works, /me knows the approver, the queue loads, and the base serves no Library
 *      path. It never loads server.ts, and every file it loads is from the extracted commit or node_modules.
 *   5  after the child: every Library row is byte-for-byte the same (count and md5 of every row, per table); every board row
 *      that was there before is still there; then THIS branch starts again (the roll-forward) and the Library is still
 *      ready, with the same rows
 * Not covered here (the PR says so): server.ts is not started, so the scheduled jobs and every other route the base commit
 * serves are not exercised; this is the board and its routes only. Postgres 16 only (CI's image).
 */
import { execFileSync, spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { QueryTypes, type Sequelize } from 'sequelize';
import { closeLibraryPlatformSchema, type PlatformSchema } from '../../db/__tests__/helpers/libraryPlatformSchema';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[libraryRollback.integration] SKIPPED: no DATABASE_URL. The rollback runs the base commit on a real Postgres in CI; without one it is not evidence.');
}

jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn(async () => { throw new Error('no sign-in mail in the rollback test'); }) }));
jest.setTimeout(280_000);

/** `git merge-base origin/main HEAD` on feat/shared-library at LB4.5. */
const BASE_COMMIT = '4aba7171059c9eabe9af43e9b7b392613cda56f8';
const BACKEND = path.resolve(__dirname, '..', '..', '..');
const LIBRARY_TABLES = ['library_items', 'library_versions', 'library_grants', 'library_installs', 'library_events'];
const BOARD_TABLES = ['board_sessions', 'board_signin_codes', 'board_tickets', 'board_ticket_events'];
const APPROVER = 'approver@lib.test';
const EMPLOYEE = 'rollback.employee@lib.test';
const DEVICE = 'rollbackdevice0001';

let ps: PlatformSchema;
let db: Sequelize;
let work = '';

const one = async <T extends object>(sql: string, replacements: Record<string, unknown> = {}): Promise<T> =>
  (await db.query<T>(sql, { replacements, type: QueryTypes.SELECT }))[0];

/** Each Library table's row count and the md5 of all its rows in a fixed order: any change to any row changes it. */
async function libraryRows(): Promise<Record<string, { n: number; md5: string | null }>> {
  const out: Record<string, { n: number; md5: string | null }> = {};
  for (const t of LIBRARY_TABLES) out[t] = await one(`SELECT count(*)::int AS n, md5(string_agg(x::text, '|' ORDER BY x::text)) AS md5 FROM ${t} x`);
  return out;
}
/** md5 of every row of each board table (a set: the base's own sign-in adds rows, but none may go). */
async function boardRows(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const t of BOARD_TABLES) out[t] = (await db.query<{ h: string }>(`SELECT md5(x::text) AS h FROM ${t} x`, { type: QueryTypes.SELECT })).map((r) => r.h);
  return out;
}

const git = (args: string[], cwd = BACKEND) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim();
function hasCommit(sha: string): boolean {
  try { git(['cat-file', '-e', `${sha}^{commit}`]); return true; } catch { return false; }
}

/** The base commit's backend/src under backend/<tmp>/backend/src. Returns { src, fetched }. */
function extractBase(sha: string): { src: string; fetched: boolean } {
  let fetched = false;
  if (!hasCommit(sha)) {
    git(['fetch', '--depth=1', 'origin', sha]); // throws (and fails the test) when the fetch fails
    fetched = true;
  }
  work = fs.mkdtempSync(path.join(BACKEND, '.library-rollback-'));
  git(['archive', '--format=tar', '-o', path.join(work, 'base.tar'), sha, 'backend/src'], path.dirname(BACKEND)); // paths from the repository root
  // Relative names only: GNU tar reads "C:" in a Windows path as a remote host.
  execFileSync('tar', ['-xf', 'base.tar'], { cwd: work, timeout: 120_000 });
  fs.rmSync(path.join(work, 'base.tar'));
  return { src: path.join(work, 'backend', 'src'), fetched };
}

interface ChildResult {
  checks: { baseHasNoLibrary?: boolean; meNeedsSignIn?: number; queueNeedsSignIn?: number; signInStart?: number; signInVerify?: number;
    me?: { status: number; known: boolean }; queue?: { status: number; hasItems: boolean }; queueWithShares?: { status: number; library: number };
    libraryMe?: number; libraryItems?: number };
  outbound: number; foreignFiles: string[]; serverTsLoaded: boolean; error: string | null;
}
function runBase(src: string): { status: number | null; result: ChildResult | null; stderr: string } {
  const runner = path.join(work, 'libraryRollbackChild.js');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'libraryRollbackChild.js'), runner);
  const tsNode = require.resolve('ts-node/register/transpile-only', { paths: [BACKEND] });
  const r = spawnSync(process.execPath, ['-r', tsNode, runner], {
    cwd: work, encoding: 'utf8', timeout: 200_000,
    env: { ...process.env, ROLLBACK_SRC: src, ROLLBACK_APPROVER: APPROVER, TS_NODE_PROJECT: path.join(BACKEND, 'tsconfig.json'), TS_NODE_TRANSPILE_ONLY: 'true' },
  });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('ROLLBACK_RESULT '));
  return { status: r.status, result: line ? JSON.parse(line.slice('ROLLBACK_RESULT '.length)) as ChildResult : null, stderr: String(r.stderr || '').slice(-3000) };
}

/** Rows in all five Library tables, through this branch's own services (no hand-written Library SQL). */
async function writeLibraryRows(): Promise<{ v1: string; v2: string; item: string; waiting: string }> {
  const { submitLibraryShare } = await import('../../services/library/librarySubmit');
  const { decideShare } = await import('../../services/library/libraryDecide');
  const { pullVersion } = await import('../../services/library/libraryPull');
  const { downloadVersion, reportState } = await import('../../services/library/libraryInstalls');
  const audiences = ['employees', 'employees_and_interns'] as const;
  const fields = { description: 'Summarize the week', whyYouUseIt: 'Saves time' };
  const share = (key: string, name: string, text: string) => submitLibraryShare({ email: EMPLOYEE, audiences, idempotencyKey: key,
    share: { type: 'prompt', name, fields, files: [{ path: 'prompt.md', text }] } });
  const approver = { decider: { email: APPROVER, isApprover: true }, libraryApprovers: [APPROVER] };
  const s1 = await share('rollback-key-0001', 'Weekly summary', 'Summarize this week in five bullets.');
  const d1 = await decideShare({ ...approver, versionId: s1.versionId, decision: 'approve', decisionKey: 'rollback-decide-01', sha256: s1.sha256,
    expectedLiveVersionId: null, audience: 'employees' });
  const s2 = await share('rollback-key-0002', 'Weekly summary', 'Summarize this week in three bullets.');
  await decideShare({ ...approver, versionId: s2.versionId, decision: 'approve', decisionKey: 'rollback-decide-02', sha256: s2.sha256,
    expectedLiveVersionId: d1.versionId, audience: 'employees_and_interns' });
  const dl = await downloadVersion({ email: EMPLOYEE, audiences, itemId: s2.itemId, versionId: s2.versionId, deviceId: DEVICE });
  await reportState({ email: EMPLOYEE, itemId: dl.itemId, deviceId: DEVICE, changes: [{ changeId: crypto.randomUUID(), number: 1, versionId: dl.versionId }] });
  await pullVersion({ puller: { email: APPROVER, isApprover: true }, libraryApprovers: [APPROVER], versionId: s2.versionId, pullKey: 'rollback-pull-0001',
    sha256: s2.sha256, reason: 'Rollback test: pulled' });
  const waiting = await share('rollback-key-0003', 'Standup notes', 'Turn these notes into a standup update.');
  return { v1: s1.versionId, v2: s2.versionId, item: s1.itemId, waiting: waiting.versionId };
}

if (HAS_DB) {
  beforeAll(async () => {
    const name = new URL(process.env.DATABASE_URL as string).pathname.replace(/^\//, '');
    if (!name.startsWith('test')) throw new Error('refusing a database whose name does not start with "test"');
    process.env.TOOL_GRANT_APPROVERS = `${APPROVER},kes@lib.test`;
    process.env.BOARD_LIBRARY_APPROVERS = APPROVER;
    process.env.BOARD_LIBRARY_AUDIENCE = 'everyone';
    const { setupLibraryPlatformSchema } = await import('../../db/__tests__/helpers/libraryPlatformSchema');
    ps = await setupLibraryPlatformSchema();
    db = ps.sequelize;
    const seed = await (await import('../../services/library/__tests__/fixtures/peopleSeed')).makeSeed(db);
    await (await import('../../services/library/__tests__/fixtures/boardPlatformSeed')).seedBoardPlatform(db);
    await seed.staff(EMPLOYEE);
  });
  afterAll(async () => {
    if (work) fs.rmSync(work, { recursive: true, force: true });
    await closeLibraryPlatformSchema();
  });
}

describeIfDb('rollback: the base commit runs on a database that has the Library, and no Library data is lost', () => {
  it('runs the base board startup and routes in a child process, then this branch again, and every Library row is unchanged', async () => {
    const ids = await writeLibraryRows();
    const state = await one<{ live: string | null; v1: string; v2: string }>(`SELECT i.live_version_id::text AS live,
      (SELECT status FROM library_versions WHERE id = :v1) AS v1, (SELECT status FROM library_versions WHERE id = :v2) AS v2
      FROM library_items i WHERE i.id = :item`, { ...ids });
    expect(state).toEqual({ live: ids.v1, v1: 'approved', v2: 'pulled' }); // the data a rollback must keep
    ps.assertNoSqlErrors();
    const before = await libraryRows();
    for (const t of LIBRARY_TABLES) expect([t, before[t].n > 0]).toEqual([t, true]);
    const boardBefore = await boardRows();

    const sha = process.env.LIBRARY_ROLLBACK_BASE || BASE_COMMIT;
    const { src, fetched } = extractBase(sha);
    expect(fs.existsSync(path.join(src, 'boot', 'boardBoot.ts'))).toBe(true);
    const child = runBase(src);
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ event: 'library_rollback_child', base: sha, fetched, status: child.status, result: child.result }));
    if (!child.result || child.status !== 0) throw new Error(`the base commit's board did not run: exit ${child.status}; ${child.result?.error ?? ''}\n${child.stderr}`);
    expect(child.result).toEqual({
      checks: {
        baseHasNoLibrary: true, meNeedsSignIn: 401, queueNeedsSignIn: 401, signInStart: 200, signInVerify: 200,
        me: { status: 200, known: true }, queue: { status: 200, hasItems: true }, queueWithShares: { status: 200, library: 0 },
        libraryMe: 404, libraryItems: 404,
      },
      outbound: 0, foreignFiles: [], serverTsLoaded: false, error: null,
    });

    expect(await libraryRows()).toEqual(before);
    const boardAfter = await boardRows();
    for (const t of BOARD_TABLES) expect([t, boardBefore[t].filter((h) => !boardAfter[t].includes(h))]).toEqual([t, []]);

    // Roll forward: this branch starts again on the same database. The Library is ready and its rows are the same.
    const { startBoard } = await import('../boardBoot');
    const { libraryReady, libraryProblemsNow } = await import('../libraryBoot');
    await startBoard();
    expect([libraryReady(), libraryProblemsNow()]).toEqual([true, []]);
    expect(await libraryRows()).toEqual(before);
    ps.assertNoSqlErrors();
  });
});
