jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAccess = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async () => () => undefined }));
jest.mock('../../services/library/libraryAccessService', () => ({ libraryAccessFor: (...a: unknown[]) => mockAccess(...a),
  librarySettings: () => ({ gate: 'everyone', libraryApprovers: [] }) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { sequelize } from '../../config/database';
import { buildEnvelope, sha256Hex } from '../../services/library/libraryHash';
import { fakeInstallDb } from '../../services/library/__tests__/fixtures/fakeInstallDb';

/**
 * LB4.1 (CC-20261201-hn2n): the three install routes through the REAL board router and requireBoard, with
 * libraryInstalls.ts on fakeInstallDb. Proves C10 (no 401/403 after sign-in; not allowed = 409, hidden = 404), the gate
 * and audience checked again on download, that state and status need sign-in only (loss of access never blocks a report),
 * the 503 readiness gate, Zod at the boundary, InstallConflict's body, and safety rule 12: no log line holds item text,
 * an email or the device id, on success, refusal or error.
 */
const TEXT = 'Velvet harbor 4417 quince semaphore';
const EMAIL = 'made.up.installer@library-install.test';
const DEV = 'device-made-up-0123456789';
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

let f: ReturnType<typeof fakeInstallDb>;
const lines: string[] = [];
let spies: jest.SpyInstance[] = [];
let item = '', v = '';
const ALL = ['employees', 'employees_and_interns'];
const access = (o: object) => mockAccess.mockResolvedValue({ role: 'employee', canUse: true, audiences: ALL, unclear: null, linked: { clear: true, emails: [], records: {} }, ...o });

beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); setLibraryReady(true); lines.length = 0;
  f = fakeInstallDb();
  item = f.id(); v = f.id();
  const envelope = buildEnvelope({ type: 'prompt', name: 'Weekly', fields: { description: TEXT }, files: [{ path: 'prompt.md', text: `${TEXT} for ${EMAIL}` }] });
  f.s.versions.push({ id: v, item, status: 'approved', audience: 'employees', envelope, sha256: sha256Hex(envelope), number: 1 });
  f.s.items.push({ id: item, type: 'prompt', name: 'Weekly', live: v });
  const keep = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ')); };
  spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(keep)),
    // any: sequelize.query/transaction have many overloads; the in-memory fake implements only the call shapes the route uses.
    jest.spyOn(sequelize, 'query').mockImplementation(f.db.query as any),
    // any: as above, for transaction's overloads.
    jest.spyOn(sequelize, 'transaction').mockImplementation(f.db.transaction as any),
  ];
  mockVerifyBoard.mockResolvedValue({ email: EMAIL, sessionId: 's1' });
  mockIdentity.mockResolvedValue({ email: EMAIL, name: 'Made Up', known: true, isApprover: false, sections: ['program'], govMember: false, govProjects: [], agentDomains: [] });
  access({});
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const H = { Authorization: 'Bearer board.token.x' };
const download = (body: object = { itemId: item, versionId: v, deviceId: DEV }) => request(app).post('/api/board/library/installs/download').set(H).send(body);
const state = (changes: object[], o: object = {}) => request(app).post('/api/board/library/installs/state').set(H).send({ itemId: item, deviceId: DEV, changes, ...o });
const status = (versions: string, device = DEV) => request(app).get(`/api/board/library/installs/status?device=${device}&versions=${versions}`).set(H);
const cid = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;
function expectClean(): void {
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line).not.toContain(TEXT);
    expect(line.toLowerCase()).not.toContain(EMAIL);
    expect(line).not.toContain(DEV);
  }
}

describe('install routes (LB4.1)', () => {
  it('download: the envelope and sha256, a grant saved, one success log line with a correlation id', async () => {
    const r = await download();
    expect(r.status).toBe(200);
    expect(sha256Hex(r.body.envelope)).toBe(r.body.sha256);
    expect(r.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.s.grants).toEqual([{ me: EMAIL, version: v, device: DEV }]);
    const json = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    expect(json.find((j) => j.event === 'board_library_downloaded')).toMatchObject({ outcome: 'success', context: { item_id: item, version_id: v } });
    expectClean();
  });

  it('download checks the gate and the audience again on this request: 409 LibraryClosed, 404 hidden, never 401 or 403', async () => {
    access({ canUse: false, audiences: [] });
    let r = await download();
    expect([r.status, r.body.error_class]).toEqual([409, 'LibraryClosed']);
    access({ role: 'intern', audiences: ['employees_and_interns'] });
    r = await download();
    expect([r.status, r.body.error_class]).toEqual([404, 'NotFound']);
    expect(r.body.envelope).toBeUndefined();
    f.s.versions[0].status = 'pulled'; access({});
    r = await download();
    expect([r.status, r.body.error_class]).toEqual([404, 'NotFound']);
    expect(f.s.grants).toEqual([]);
    expectClean();
  });

  it('download of a version that is no longer live: 409 LiveVersionChanged, no content', async () => {
    const v2 = f.id(); f.s.versions.push({ ...f.s.versions[0], id: v2, number: 2 }); f.s.items[0].live = v2;
    const r = await download();
    expect([r.status, r.body.error_class]).toEqual([409, 'LiveVersionChanged']);
    expect(r.body.envelope).toBeUndefined();
    expect(f.s.grants).toEqual([]);
  });

  it('Zod at the boundary: extra fields, bad ids and bad devices are 400 Invalid, before any query', async () => {
    for (const body of [{ itemId: item, versionId: v, deviceId: DEV, extra: TEXT }, { itemId: 'x', versionId: v, deviceId: DEV }, { itemId: item, versionId: v, deviceId: 'short' }, {}]) {
      const r = await download(body);
      expect([r.status, r.body.error_class]).toEqual([400, 'Invalid']);
    }
    expect((await state([{ changeId: cid(1), number: 1, versionId: null, x: 1 }])).status).toBe(400);
    expect((await state(Array.from({ length: 101 }, (_, i) => ({ changeId: cid(i), number: i + 1, versionId: null })))).status).toBe(400);
    expect((await status('nope')).status).toBe(400);
    expect((await status(cid(1), 'x')).status).toBe(400);
    expect(f.s.calls).toEqual([]);
    expectClean();
  });

  it('state and status need sign-in only: they work with the gate closed and the item hidden (C12, D11)', async () => {
    await download();
    access({ canUse: false, audiences: [], role: 'unknown' });
    f.s.versions[0].status = 'pulled';
    const r = await state([{ changeId: cid(1), number: 1, versionId: v }]);
    expect([r.status, r.body]).toEqual([200, { received: 1 }]);
    expect(f.s.installs[0]).toMatchObject({ version: v, last: 1 });
    const s = await status(`${v},${cid(9)}`);
    expect([s.status, s.body]).toEqual([200, { versions: { [v]: 'pulled', [cid(9)]: 'unknown' }, replacements: {} }]);
    // The download asked for access, and (LB4.4) the status asked once more, only because a version was pulled.
    expect(mockAccess).toHaveBeenCalledTimes(2);
    expectClean();
  });
});

// Its own block (not nested above) so neither callback passes the 100-line function limit; the hooks above are file-wide.
describe('install routes (LB4.1)', () => {
  describe('LB4.4: the replacement for a pulled version (D11, C8, D2)', () => {
    /** v (employees) was live; v2 is pulled after the person added it, and v is live again. */
    async function pulledV2(audience = 'employees'): Promise<string> {
      const v2 = f.id();
      f.s.versions.push({ ...f.s.versions[0], id: v2, number: 2, audience: 'employees_and_interns' });
      f.s.items[0].live = v2;
      await download({ itemId: item, versionId: v2, deviceId: DEV });
      f.s.versions.find((x) => x.id === v2)!.status = 'pulled';
      f.s.versions[0].audience = audience;
      f.s.items[0].live = v;
      return v2;
    }
    it('names the version live now, for a pulled version the person may see; nothing for one not pulled', async () => {
      const v2 = await pulledV2();
      await download(); // v is live again, and granted too
      const r = await status(`${v2},${v}`);
      expect([r.status, r.body]).toEqual([200, { versions: { [v2]: 'pulled', [v]: 'not_pulled' }, replacements: { [v2]: { versionId: v, versionNumber: 1 } } }]);
      expectClean();
    });
    it('an intern who added the version for employees and interns is told it was pulled, but v1 (employees only) is NOT named (C8)', async () => {
      const v2 = await pulledV2('employees');
      access({ role: 'intern', audiences: ['employees_and_interns'] });
      const r = await status(v2);
      expect(r.body).toEqual({ versions: { [v2]: 'pulled' }, replacements: {} });
    });
    it('someone who can no longer use the Library still gets the pull status, and no replacement', async () => {
      const v2 = await pulledV2();
      // canUse is what decides: the audiences an access answer still lists are not used once the Library is closed.
      access({ canUse: false, audiences: ['employees', 'employees_and_interns'], role: 'employee' });
      expect((await status(v2)).body).toEqual({ versions: { [v2]: 'pulled' }, replacements: {} });
    });
    it('a failed access lookup still answers the status, names no replacement, and logs only the error class', async () => {
      const v2 = await pulledV2();
      mockAccess.mockRejectedValue(Object.assign(new Error(`lookup for ${EMAIL} failed`), { name: 'SequelizeConnectionError' }));
      const r = await status(v2);
      expect([r.status, r.body]).toEqual([200, { versions: { [v2]: 'pulled' }, replacements: {} }]);
      expect(lines.some((l) => /board_library_install_status_access/.test(l) && /SequelizeConnectionError/.test(l))).toBe(true);
      expectClean();
    });
    it('nothing pulled: the access lookup is not even made', async () => {
      await download();
      jest.clearAllMocks();
      expect((await status(v)).body).toEqual({ versions: { [v]: 'not_pulled' }, replacements: {} });
      expect(mockAccess).not.toHaveBeenCalled();
    });
  });

  it('a conflict is 409 InstallConflict with only the highest number; a missing item is the normal success', async () => {
    await download();
    await state([{ changeId: cid(1), number: 1, versionId: v }]);
    const r = await state([{ changeId: cid(2), number: 1, versionId: null }]);
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: expect.any(String), error_class: 'InstallConflict', correlationId: expect.any(String), lastChangeNumber: 1 });
    const missing = await state([{ changeId: cid(3), number: 1, versionId: null }], { itemId: cid(77) });
    expect([missing.status, missing.body]).toEqual([200, { received: 1 }]);
    expectClean();
  });

  it('errors: a database error whose message holds both values is 500 or 503, and the logs hold neither; 503 when not ready', async () => {
    f.s.fail = { failOn: '', error: Object.assign(new Error(`dup (${EMAIL}) "${TEXT}" ${DEV}`), { name: 'SequelizeDatabaseError', parent: { code: '23505', detail: `${EMAIL} ${TEXT}` } }) };
    expect((await download()).status).toBe(500);
    f.s.fail = { failOn: '', error: Object.assign(new Error(`${EMAIL}`), { name: 'SequelizeDatabaseError', parent: { code: '57014' } }) };
    expect((await state([{ changeId: cid(1), number: 1, versionId: null }])).status).toBe(503);
    setLibraryReady(false, ['library_grants is missing']);
    for (const r of [await download(), await state([]), await status(v)]) expect([r.status, r.body.error_class]).toEqual([503, 'LibraryUnavailable']);
    expectClean();
  });

  it('no sign-in is the board\'s ordinary 401, before any Library code runs', async () => {
    const r = await request(app).post('/api/board/library/installs/download').send({ itemId: item, versionId: v, deviceId: DEV });
    expect(r.status).toBe(401);
    expect(f.s.calls).toEqual([]);
  });
});
