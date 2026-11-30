jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockStart = jest.fn(), mockVerifySignIn = jest.fn(), mockRevoke = jest.fn(), mockSend = jest.fn();
const mockGov = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: (...a: unknown[]) => mockStart(...a),
  verifySignIn: (...a: unknown[]) => mockVerifySignIn(...a), sqlBoardSessionStore: { revokeSession: (...a: unknown[]) => mockRevoke(...a) },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: (...a: unknown[]) => mockSend(...a) }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGov(...a) }));

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router, { setBoardReady } from '../boardRoutes';

/** Tab Board API through real Express routing (services mocked). Gov Contracts pilot, CC-20261130-u0st. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); }); // stands in for adminRoutes below

const STATE = 'a'.repeat(48);
const OMOLOLA = { email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [], govMember: true, govProjects: ['p1'], agentDomains: [] };
const ALI = { email: 'ali@colaberry.com', name: 'Ali', known: true, isApprover: true, sections: ['gov_contracts', 'program'], govMember: false, govProjects: [], agentDomains: [] };
const board = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer board.token.x' }; };

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('mount order and readiness', () => {
  it('server.ts mounts the board router ABOVE adminRoutes (below, board tokens would be 401d by stray requireAdmin guards)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'server.ts'), 'utf8');
    const board = src.indexOf('app.use(boardRoutes)'), admin = src.indexOf('app.use(adminRoutes)');
    expect(board).toBeGreaterThan(0); expect(board).toBeLessThan(admin);
    expect(src).toContain('await startBoard()');
  });
  it('until the tables exist every board call is a 503', async () => {
    setBoardReady(false);
    expect((await request(app).get('/api/board/me').set(board(OMOLOLA))).status).toBe(503);
    expect((await request(app).post('/api/board/session/verify').send({ email: 'a@x.com', code: '123456', state: STATE })).status).toBe(503);
  });
  it('an unknown board path is a 404 here, never a fall-through into the admin routes', async () => {
    const r = await request(app).get('/api/board/nope').set(board(OMOLOLA));
    expect(r.status).toBe(404);
  });
});

describe('sign-in', () => {
  it('start: the same answer for a known and an unknown email (no account probing); malformed is 400', async () => {
    mockStart.mockResolvedValueOnce('sent').mockResolvedValueOnce('unknown');
    const a = await request(app).post('/api/board/session/start').send({ email: 'Sharath@X.com', state: STATE });
    const b = await request(app).post('/api/board/session/start').send({ email: 'nobody@x.com', state: STATE });
    expect(a.status).toBe(200); expect(b.status).toBe(200); expect(a.body).toEqual(b.body);
    expect(mockStart.mock.calls[0][0]).toBe('sharath@x.com'); expect(mockStart.mock.calls[0][1]).toBe(STATE);
    // the identity check it is given asks Enterprise whether the email is known
    mockIdentity.mockResolvedValue({ known: true }); expect(await mockStart.mock.calls[0][2]('sharath@x.com')).toBe(true);
    expect(mockStart.mock.calls[0][3]).toBe(require('../../services/board/boardCodeEmail').sendBoardSignInCode);
    expect((await request(app).post('/api/board/session/start').send({ email: 'not an email', state: STATE })).status).toBe(400);
  });
  it('start: throttled is 429; an email that could not be sent is a 503, never a false "sent"', async () => {
    mockStart.mockResolvedValueOnce('throttled');
    expect((await request(app).post('/api/board/session/start').send({ email: 'a@x.com', state: STATE })).status).toBe(429);
    mockStart.mockResolvedValueOnce('failed');
    const r = await request(app).post('/api/board/session/start').send({ email: 'a@x.com', state: STATE });
    expect(r.status).toBe(503); expect(r.body.error).toMatch(/could not be sent/);
    // Per IP, 5 starts a minute: the sixth is refused by the limiter before anything is looked up.
    const n = mockStart.mock.calls.length;
    const lim = await request(app).post('/api/board/session/start').send({ email: 'a@x.com', state: STATE });
    expect(lim.status).toBe(429); expect(lim.body.reason).toBe('signin_start'); expect(mockStart.mock.calls.length).toBe(n);
  });
  it('verify: a 6-digit code only; refused is 401; right returns the token', async () => {
    expect((await request(app).post('/api/board/session/verify').send({ email: 'a@x.com', code: '12345', state: STATE })).status).toBe(400);
    expect((await request(app).post('/api/board/session/verify').send({ email: 'a@x.com', code: 'abcdef', state: STATE })).status).toBe(400);
    mockVerifySignIn.mockResolvedValue(null);
    expect((await request(app).post('/api/board/session/verify').send({ email: 'a@x.com', code: '123456', state: STATE })).status).toBe(401);
    mockVerifySignIn.mockResolvedValue({ token: 't.t.t', email: 'a@x.com', expiresAt: '2026-12-30T00:00:00.000Z' });
    const r = await request(app).post('/api/board/session/verify').send({ email: 'A@x.com', code: '123456', state: STATE });
    expect(r.status).toBe(200); expect(r.body.token).toBe('t.t.t');
    expect(mockVerifySignIn).toHaveBeenLastCalledWith('a@x.com', '123456', STATE);
  });
  it('a web token (portal or admin) is never accepted as a board sign-in', async () => {
    mockVerifyBoard.mockResolvedValue(null);
    const web = { Authorization: 'Bearer ' + jwt.sign({ role: 'super_admin', email: 'ali@colaberry.com' }, 'test-secret') };
    expect((await request(app).get('/api/board/me').set(web)).status).toBe(401);
  });
  it('every other board call needs a live board sign-in', async () => {
    expect((await request(app).get('/api/board/me')).status).toBe(401);
    mockVerifyBoard.mockResolvedValue(null);
    expect((await request(app).get('/api/board/me').set({ Authorization: 'Bearer x.y.z' })).status).toBe(401);
  });
  it('signout revokes this board session', async () => {
    const r = await request(app).post('/api/board/session/signout').set(board(OMOLOLA));
    expect(r.status).toBe(200); expect(mockRevoke).toHaveBeenCalledWith('s1');
  });
});

describe('me and gov', () => {
  it('me: who you are by email, what you can read, your gov projects and agent domains', async () => {
    const r = await request(app).get('/api/board/me').set(board(OMOLOLA));
    expect(r.status).toBe(200);
    expect(r.body).toEqual(OMOLOLA);
    expect(r.body.sessionId).toBeUndefined();
  });
  it('gov: the membership-scoped lines; a failure is a 500 that leaks nothing', async () => {
    mockGov.mockResolvedValue({ scope: 'member', contracts: [] });
    expect((await request(app).get('/api/board/gov').set(board(OMOLOLA))).body).toEqual({ scope: 'member', contracts: [] });
    mockGov.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get('/api/board/gov').set(board(OMOLOLA));
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});

describe('no second request system (decision C)', () => {
  it('every old /api/board/requests path is a 404 from the board router, never a fall-through', async () => {
    for (const [verb, p] of [['get', '/api/board/requests'], ['post', '/api/board/requests'],
      ['get', '/api/board/requests/11111111-1111-4111-8111-111111111111'],
      ['post', '/api/board/requests/11111111-1111-4111-8111-111111111111/decision']] as const) {
      const r = await (request(app) as any)[verb](p).set(board(ALI)).send({});
      expect(r.status).toBe(404);
    }
  });
});
