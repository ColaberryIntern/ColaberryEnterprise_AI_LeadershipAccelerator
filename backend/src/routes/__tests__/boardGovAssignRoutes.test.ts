jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
const mockInterns = jest.fn(), mockBids = jest.fn(), mockStart = jest.fn(), mockGet = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govAssignServer', () => ({ listInterns: () => mockInterns(), listAssignableBids: (...a: unknown[]) => mockBids(...a) }));
jest.mock('../../services/board/govAssignRuns', () => ({ startAssignRun: (...a: unknown[]) => mockStart(...a), getAssignRun: (...a: unknown[]) => mockGet(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { govDeciders } from '../board/boardRouteKit';

/** GV1.4: gov-bid assignment on the server, behind the board sign-in and the gov-decider guard (Ali only by default). */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: false, govProjects: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true };
const INTERN = { ...base, email: 'omolola@gmail.com', isApprover: false, govMember: true };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const KEY = 'gws:735ff75e-295f-4e1b-90f2-1d9f1c849673';
const UUID = '11111111-2222-3333-4444-555555555555';
const RUN = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); delete process.env.GOV_DECIDERS; });
afterEach(() => errSpy.mockRestore());

describe('govDeciders', () => {
  it('defaults to Ali only; an env list replaces it, trimmed and lower-cased', () => {
    expect(govDeciders(undefined)).toEqual(['ali@colaberry.com']);
    expect(govDeciders(' ')).toEqual(['ali@colaberry.com']);
    expect(govDeciders(' Ali@colaberry.com , ram@colaberry.com ')).toEqual(['ali@colaberry.com', 'ram@colaberry.com']);
  });
});

describe('POST /api/board/gov/assign', () => {
  it('Ali: 202 with the run, the actor is his board email', async () => {
    mockStart.mockResolvedValue({ run: { id: RUN, key: KEY, status: 'running' }, started: true });
    const r = await request(app).post('/api/board/gov/assign').set(as(ALI)).send({ key: KEY, assignee: UUID });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ runId: RUN, key: KEY, status: 'running', started: true });
    expect(mockStart).toHaveBeenCalledWith({ key: KEY, assignee: UUID, actor: 'ali@colaberry.com' });
  });
  it('a second press joins the running run (started: false), never a second run', async () => {
    mockStart.mockResolvedValue({ run: { id: RUN, key: KEY, status: 'running' }, started: false });
    const r = await request(app).post('/api/board/gov/assign').set(as(ALI)).send({ key: KEY, assignee: UUID });
    expect(r.status).toBe(202); expect(r.body.started).toBe(false); expect(r.body.runId).toBe(RUN);
  });
  it('Kes (an approver, not the decider) 403; an intern 403; no sign-in 401; nothing started', async () => {
    expect((await request(app).post('/api/board/gov/assign').set(as(KES)).send({ key: KEY, assignee: UUID })).status).toBe(403);
    expect((await request(app).post('/api/board/gov/assign').set(as(INTERN)).send({ key: KEY, assignee: UUID })).status).toBe(403);
    expect((await request(app).post('/api/board/gov/assign').send({ key: KEY, assignee: UUID })).status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled();
  });
  it('GOV_DECIDERS can name someone else (and then Ali is out)', async () => {
    process.env.GOV_DECIDERS = 'kes@colaberry.com';
    mockStart.mockResolvedValue({ run: { id: RUN, key: KEY, status: 'running' }, started: true });
    expect((await request(app).post('/api/board/gov/assign').set(as(KES)).send({ key: KEY, assignee: UUID })).status).toBe(202);
    expect((await request(app).post('/api/board/gov/assign').set(as(ALI)).send({ key: KEY, assignee: UUID })).status).toBe(403);
  });
  it('400 on a bad key, a bad assignee, injection, or extra fields', async () => {
    for (const body of [{}, { key: 'gws:x;rm -rf /', assignee: UUID }, { key: KEY, assignee: 'nope' }, { key: KEY, assignee: UUID, go: 1 }]) {
      expect((await request(app).post('/api/board/gov/assign').set(as(ALI)).send(body)).status).toBe(400);
    }
    expect(mockStart).not.toHaveBeenCalled();
  });
  it('500 logged when the run cannot be claimed', async () => {
    mockStart.mockRejectedValue(new TypeError('db down'));
    expect((await request(app).post('/api/board/gov/assign').set(as(ALI)).send({ key: KEY, assignee: UUID })).status).toBe(500);
  });
});

describe('GET /api/board/gov/assign/:runId', () => {
  it('returns the run with its result', async () => {
    mockGet.mockResolvedValue({ id: RUN, key: KEY, status: 'done', result: { text: 'Assigned to Omolola', deliveryProjectId: 'dp1' }, error: null, errorClass: null });
    const r = await request(app).get(`/api/board/gov/assign/${RUN}`).set(as(ALI));
    expect(r.status).toBe(200); expect(r.body.status).toBe('done'); expect(r.body.result.deliveryProjectId).toBe('dp1');
  });
  it('404 for an unknown or malformed id; 403 for Kes', async () => {
    mockGet.mockResolvedValue(null);
    expect((await request(app).get(`/api/board/gov/assign/${RUN}`).set(as(ALI))).status).toBe(404);
    expect((await request(app).get('/api/board/gov/assign/not-a-uuid').set(as(ALI))).status).toBe(404);
    expect((await request(app).get(`/api/board/gov/assign/${RUN}`).set(as(KES))).status).toBe(403);
  });
});

describe('pickers', () => {
  it('interns and assignable bids for Ali; 403 for Kes', async () => {
    mockInterns.mockResolvedValue([{ identityId: UUID, email: 'o@x.com', name: 'Omolola', hasProject: true, onGov: true }]);
    mockBids.mockResolvedValue([{ key: KEY, title: 'Chatbot', agency: 'County', deadline: '2026-12-20' }]);
    expect((await request(app).get('/api/board/gov/interns').set(as(ALI))).body.interns[0].name).toBe('Omolola');
    expect((await request(app).get('/api/board/gov/assignable').set(as(ALI))).body.bids[0].key).toBe(KEY);
    expect((await request(app).get('/api/board/gov/interns').set(as(KES))).status).toBe(403);
  });
});
