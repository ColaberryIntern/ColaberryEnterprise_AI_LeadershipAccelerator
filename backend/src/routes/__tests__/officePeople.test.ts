jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockRecent = jest.fn(), mockOpenDm = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardPresence', () => ({ ...jest.requireActual('../../services/board/boardPresence'),
  sqlPresenceStore: { beat: jest.fn(), recent: (...a: unknown[]) => mockRecent(...a) } }));
jest.mock('../../services/communityRooms/dmService', () => ({ openDm: (...a: unknown[]) => mockOpenDm(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { sequelize } from '../../config/database';
import { __resetOnlineForTests } from '../../services/board/boardOnline';
import { canSeePerson, type OnlinePerson } from '../../services/board/onlineNow';
import { officeAudience } from '../../services/board/officeAudience';

/**
 * WC2.1 (CC-20261205-sch1): the office People list. It goes through the real boardRoutes, so the office audience is the one
 * boardRoutes registers at load (no test-side registration). Staff see staff; an intern still sees only their own rules;
 * Message opens the same thread twice; someone not in your list is 403.
 */
const app = express();
app.use(express.json());
app.use(router);

const base = { known: true, sections: [], agentDomains: [] as string[], govMember: false, govProjects: [] as string[], isApprover: false, mgmtRole: null as string | null };
const who: Record<string, Record<string, unknown>> = {
  'jackie@colaberry.com': { ...base, email: 'jackie@colaberry.com', name: 'Jackie', staff: true, mgmtRole: 'admissions' },
  'piyush@colaberry.com': { ...base, email: 'piyush@colaberry.com', name: 'Piyush', staff: true, mgmtRole: 'curriculum_ops' },
  'ruth@x.com': { ...base, email: 'ruth@x.com', name: 'Ruth', agentDomains: ['finance'] },
  'omar@x.com': { ...base, email: 'omar@x.com', name: 'Omar', agentDomains: ['finance'] },
};
const ENR: Record<string, string> = {
  'jackie@colaberry.com': '11111111-1111-4111-8111-111111111111', 'piyush@colaberry.com': '22222222-2222-4222-8222-222222222222',
  'ruth@x.com': '33333333-3333-4333-8333-333333333333', 'omar@x.com': '44444444-4444-4444-8444-444444444444',
};
const as = (email: string) => { mockVerifyBoard.mockResolvedValue({ email, sessionId: 's1' }); return { Authorization: 'Bearer b.t.x' }; };
const now = Date.now();

let warn: jest.SpyInstance, err: jest.SpyInstance, query: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); __resetOnlineForTests();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined); err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockIdentity.mockImplementation(async (e: string) => who[e.toLowerCase()]);
  mockRecent.mockResolvedValue(Object.keys(who).map((email) => ({ email, seen: new Date(now - 10_000), active: new Date(now - 10_000) })));
  // enrollmentsFor: the latest enrollment per email.
  query = jest.spyOn(sequelize, 'query').mockImplementation((async (_sql: string, opts: { replacements: { emails: string[] } }) =>
    opts.replacements.emails.filter((e) => ENR[e]).map((e) => ({ email: e, id: ENR[e], cohortId: null }))) as never);
  // The portal's openDm is idempotent by the sorted-pair slug: the same pair always gets the same room.
  mockOpenDm.mockImplementation(async (a: string, b: string) => ({ roomId: 'room-' + [a, b].sort().join('-') }));
});
afterEach(() => { warn.mockRestore(); err.mockRestore(); query.mockRestore(); });

describe('the office audience rule', () => {
  const p = (x: Record<string, unknown>) => x as unknown as OnlinePerson;
  it('admits a pair only when both are staff', () => {
    expect(officeAudience(p(who['jackie@colaberry.com']), p(who['piyush@colaberry.com']))).toBe(true);
    expect(officeAudience(p(who['jackie@colaberry.com']), p(who['ruth@x.com']))).toBe(false);
    expect(officeAudience(p(who['ruth@x.com']), p(who['jackie@colaberry.com']))).toBe(false);
    expect(officeAudience(p({ ...who['jackie@colaberry.com'], staff: undefined }), p(who['piyush@colaberry.com']))).toBe(false);
  });
  it('is registered by boardRoutes: two employees with unrelated roles see each other; never themselves; never unknown', () => {
    expect(canSeePerson(p(who['jackie@colaberry.com']), p(who['piyush@colaberry.com']))).toBe(true);
    expect(canSeePerson(p(who['jackie@colaberry.com']), p(who['jackie@colaberry.com']))).toBe(false);
    expect(canSeePerson(p(who['jackie@colaberry.com']), p({ ...who['piyush@colaberry.com'], known: false }))).toBe(false);
  });
});

describe('GET /api/board/online in the office', () => {
  it('an employee sees the other employee, grouped as employee, with a Message key and no email', async () => {
    const r = await request(app).get('/api/board/online').set(as('jackie@colaberry.com'));
    expect(r.status).toBe(200);
    expect(r.body.people).toEqual([{ peerKey: ENR['piyush@colaberry.com'], name: 'Piyush', relation: expect.any(String), kind: 'employee', status: 'active', lastSeen: null }]);
    expect(JSON.stringify(r.body)).not.toContain('@');
  });
  it('an intern still cannot see a staff-only person (the office audience does not widen intern rules)', async () => {
    const r = await request(app).get('/api/board/online').set(as('ruth@x.com'));
    expect(r.status).toBe(200);
    expect(r.body.people.map((x: { name: string }) => x.name)).not.toContain('Jackie');
    expect(r.body.people.map((x: { name: string }) => x.name)).not.toContain('Piyush');
  });
  it('a student-only sign-in calling it directly sees no one (an empty list), and cannot open a thread with staff', async () => {
    who['stu@gmail.com'] = { ...base, email: 'stu@gmail.com', name: 'Stu', known: false, student: { enrollmentId: 'e-stu', cohortId: 'c1', activeProjectId: null } };
    try {
      const r = await request(app).get('/api/board/online').set(as('stu@gmail.com'));
      expect([200, 401, 403]).toContain(r.status);
      if (r.status === 200) expect(r.body.people).toEqual([]);
      const o = await request(app).post('/api/board/messages/open').set(as('stu@gmail.com')).send({ peerKey: ENR['jackie@colaberry.com'] });
      expect(o.status).toBe(403); expect(mockOpenDm).not.toHaveBeenCalled();
    } finally { delete who['stu@gmail.com']; }
  });
  it('401 without a sign-in', async () => {
    expect((await request(app).get('/api/board/online')).status).toBe(401);
  });
});

describe('POST /api/board/messages/open from the office', () => {
  it('opening twice gives the same room (one thread per pair)', async () => {
    const a = await request(app).post('/api/board/messages/open').set(as('jackie@colaberry.com')).send({ peerKey: ENR['piyush@colaberry.com'] });
    const b = await request(app).post('/api/board/messages/open').set(as('jackie@colaberry.com')).send({ peerKey: ENR['piyush@colaberry.com'] });
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    expect(a.body.roomId).toBe(b.body.roomId);
    expect(mockOpenDm).toHaveBeenNthCalledWith(1, ENR['jackie@colaberry.com'], ENR['piyush@colaberry.com'], null);
    expect(mockOpenDm).toHaveBeenNthCalledWith(2, ENR['jackie@colaberry.com'], ENR['piyush@colaberry.com'], null);
  });
  it('someone hidden from you (not in your list) → 403 and no thread is opened', async () => {
    const r = await request(app).post('/api/board/messages/open').set(as('ruth@x.com')).send({ peerKey: ENR['jackie@colaberry.com'] });
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('NotInYourList');
    expect(mockOpenDm).not.toHaveBeenCalled();
  });
  it('400 for a key that is not a uuid', async () => {
    expect((await request(app).post('/api/board/messages/open').set(as('jackie@colaberry.com')).send({ peerKey: 'jackie' })).status).toBe(400);
  });
});
