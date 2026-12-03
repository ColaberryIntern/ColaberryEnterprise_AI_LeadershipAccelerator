jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockLookup = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(),
  verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async () => () => undefined }));
jest.mock('../../services/library/libraryPeople', () => ({ ...jest.requireActual('../../services/library/libraryPeople'),
  createLinkedPeople: () => (email: string, t: unknown) => mockLookup(email, t) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setLibraryReady } from '../../boot/libraryBoot';
import { sequelize } from '../../config/database';
import { fakePullDb, pullState, resetPullDb } from '../../services/library/__tests__/fixtures/fakePullDb';

/**
 * LB4.4 (CC-20261201-hn2n): POST /api/board/library/versions/:id/pull through the REAL board router, requireBoard and
 * libraryPull.ts, on fakePullDb (rolls back like Postgres). Proves M0 Q3 = B at the route (only the Library approver; a
 * non-approver, Kes, an intern with management access and an unknown email are all refused with 409 NotAllowed, never
 * 401 or 403 after sign-in, C10), the signed-out 401 before any Library code, Zod at the boundary, the 503 readiness gate,
 * and safety rule 12: every log line this route writes on success, refusal and error, with item text, a reason and an
 * email made up for the test, holds none of them.
 */
const ALI = 'made.up.approver@library-pull.test', KES = 'made.up.kes@library-pull.test';
const TEXT = 'Juniper lantern 5521 octave meridian';
const REASON = `It leaks ${TEXT} to a vendor`;
const SENDER = 'made.up.sender@library-pull.test';
process.env.BOARD_LIBRARY_APPROVERS = ALI;
const ITEM = '11111111-1111-4111-8111-111111111111', V1 = '22222222-2222-4222-8222-222222222221', V2 = '22222222-2222-4222-8222-222222222222';
const SHA2 = '2'.repeat(64);
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const who = (email: string, o: object = {}) => ({ email, name: 'N', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [], ...o });
const PEOPLE: Record<string, object> = {
  libraryApprover: who(ALI, { isApprover: true }),
  boardApprover: who(KES, { isApprover: true }),
  employee: who('made.up.employee@library-pull.test', { sections: ['program'] }),
  internWithMgmt: who('made.up.intern@library-pull.test', { sections: ['program'] }),
  unknown: who('made.up.nobody@library-pull.test', { known: false }),
};
const as = (kind: string) => {
  const p = PEOPLE[kind] as { email: string };
  mockVerifyBoard.mockResolvedValue({ email: p.email, sessionId: 's1' });
  mockIdentity.mockResolvedValue(p);
  return { Authorization: 'Bearer board.token.x' };
};
const lines: string[] = [];
let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); setLibraryReady(true); lines.length = 0;
  resetPullDb();
  pullState.items = [{ id: ITEM, live_version_id: V2 }];
  pullState.versions = [
    { id: V1, item_id: ITEM, sha256: '1'.repeat(64), status: 'approved', submitter_email: SENDER, version_number: 1, approved_audience: 'employees' },
    { id: V2, item_id: ITEM, sha256: SHA2, status: 'approved', submitter_email: SENDER, version_number: 2, approved_audience: 'employees_and_interns' },
  ];
  mockLookup.mockImplementation(async (email: string) => ({ clear: true, emails: [email], records: { enrollment: [], admin: [], lead: [], identity: [], member: [], person: [], outside: [] } }));
  const keep = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ')); };
  spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation(keep)),
    jest.spyOn(sequelize, 'query').mockImplementation(fakePullDb.query as never),
    jest.spyOn(sequelize, 'transaction').mockImplementation(fakePullDb.transaction as never),
  ];
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const body = (o: object = {}) => ({ pullKey: 'pull-key-route-1', sha256: SHA2, reason: REASON, ...o });
const pull = (kind: string | null, b: object = body(), id = V2) => {
  const r = request(app).post(`/api/board/library/versions/${id}/pull`);
  return (kind ? r.set(as(kind)) : r).send(b);
};
function expectClean(): void {
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line).not.toContain(TEXT);
    expect(line.toLowerCase()).not.toMatch(/@library-pull\.test/);
  }
}

describe('POST /api/board/library/versions/:id/pull (LB4.4)', () => {
  it('the Library approver pulls v2: v1 is live again, the answer names it, one log line with the reason\'s length only', async () => {
    const r = await pull('libraryApprover');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ versionId: V2, itemId: ITEM, status: 'pulled', liveVersionId: V1, replacement: { versionId: V1, versionNumber: 1, audience: 'employees' },
      outcome: 'restored', replayed: false });
    const line = JSON.parse(lines.find((l) => l.includes('board_library_pulled'))!);
    expect(line).toMatchObject({ outcome: 'success', context: { version_id: V2, outcome: 'restored', reason_length: REASON.length, replayed: false } });
    expect(mockLookup).toHaveBeenCalledWith(ALI, { id: 'savepoint' });
    expectClean();
  });

  it.each(['boardApprover', 'employee', 'internWithMgmt', 'unknown'])('%s is refused with 409 NotAllowed and nothing changes (never 401 or 403)', async (kind) => {
    const r = await pull(kind);
    expect([r.status, r.body.error_class]).toEqual([409, 'NotAllowed']);
    expect(pullState.calls).toEqual([]);
    expect(pullState.items[0].live_version_id).toBe(V2);
    expectClean();
  });

  it('signed out: the board\'s ordinary 401, before any Library code runs', async () => {
    const r = await pull(null);
    expect(r.status).toBe(401);
    expect(pullState.calls).toEqual([]);
    expect(mockIdentity).not.toHaveBeenCalled();
  });

  it('Zod at the boundary: no reason, a blank reason, an extra field or a bad hash is 400 Invalid, before any query', async () => {
    for (const b of [body({ reason: undefined }), body({ reason: '  ' }), body({ audience: 'employees' }), body({ sha256: 'x' }), body({ reason: 'x'.repeat(2001) })]) {
      const r = await pull('libraryApprover', b);
      expect([r.status, r.body.error_class]).toEqual([400, 'Invalid']);
    }
    expect(pullState.calls).toEqual([]);
    expectClean();
  });

  it('a second pull with another key is 409 NotPullable; the same key again is the first answer', async () => {
    expect((await pull('libraryApprover')).status).toBe(200);
    const again = await pull('libraryApprover');
    expect([again.status, again.body.replayed, again.body.liveVersionId]).toEqual([200, true, V1]);
    const other = await pull('libraryApprover', body({ pullKey: 'pull-key-route-2' }));
    expect([other.status, other.body.error_class]).toEqual([409, 'NotPullable']);
    expect(pullState.events).toHaveLength(1);
    expectClean();
  });

  it('a database error whose message holds the reason and an email is 500 or 503, and the logs hold neither; 503 when not ready', async () => {
    pullState.failOn = 'pull';
    expect((await pull('libraryApprover')).status).toBe(500);
    jest.spyOn(sequelize, 'transaction').mockImplementationOnce((async () => {
      throw Object.assign(new Error(`timeout for ${ALI}: ${REASON}`), { name: 'SequelizeDatabaseError', parent: { code: '57014' } });
    }) as never);
    expect((await pull('libraryApprover')).status).toBe(503);
    setLibraryReady(false, ['library_events is missing']);
    const r = await pull('libraryApprover');
    expect([r.status, r.body.error_class]).toEqual([503, 'LibraryUnavailable']);
    expect(pullState.items[0].live_version_id).toBe(V2);
    expectClean();
  });

  it('a lookup that is unclear pulls and makes nothing live; its alert names a link and an id, never an email', async () => {
    mockLookup.mockResolvedValue({ clear: false, reason: 'missing_record', detail: { link: 'leads.by_id', recordKind: 'lead', recordId: SENDER } });
    const r = await pull('libraryApprover');
    expect([r.status, r.body.outcome, r.body.liveVersionId]).toEqual([200, 'lookup_unclear', null]);
    expect(lines.some((l) => l.includes('library_pull_identity_unclear'))).toBe(true);
    expectClean(); // the record id held an address, and it was left out
  });
});
