jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockStart = jest.fn(), mockVerifySignIn = jest.fn(), mockRevoke = jest.fn(), mockSend = jest.fn();
const mockGov = jest.fn(), mockCreate = jest.fn(), mockList = jest.fn(), mockGet = jest.fn(), mockDecide = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: (...a: unknown[]) => mockStart(...a),
  verifySignIn: (...a: unknown[]) => mockVerifySignIn(...a), sqlBoardSessionStore: { revokeSession: (...a: unknown[]) => mockRevoke(...a) },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: (...a: unknown[]) => mockSend(...a) }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGov(...a) }));
jest.mock('../../services/board/boardRequestService', () => {
  const actual = jest.requireActual('../../services/board/boardRequestService');
  return { ...actual, createRequest: (...a: unknown[]) => mockCreate(...a), listRequests: (...a: unknown[]) => mockList(...a),
    getRequest: (...a: unknown[]) => mockGet(...a), decideRequest: (...a: unknown[]) => mockDecide(...a) };
});

import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router, { setBoardReady } from '../boardRoutes';
import { BoardRequestError } from '../../services/board/boardRequestService';

/** Tab Board API through real Express routing (services mocked). Gov Contracts pilot, CC-20261130-u0st. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); }); // stands in for adminRoutes below

const STATE = 'a'.repeat(48);
const OMOLOLA = { email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [], govMember: true };
const ALI = { email: 'ali@colaberry.com', name: 'Ali', known: true, isApprover: true, sections: ['gov_contracts', 'program'], govMember: false };
const ROW = { id: '11111111-1111-4111-8111-111111111111', requester_email: 'omolola@gmail.com', requester_name: 'Omolola', section: 'gov_contracts', kind: 'ask',
  title: 'Need the dossier answers', body: '3 questions', record_ref: null, context: null, status: 'open', decided_by_email: null, decided_at: null,
  decision_note: null, created_at: '2026-11-30T15:00:00.000Z', updated_at: '2026-11-30T15:00:00.000Z' };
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
  it('me: who you are by email, what you can read and what you can ask about', async () => {
    const r = await request(app).get('/api/board/me').set(board(OMOLOLA));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ...OMOLOLA, canAskAbout: ['general', 'gov_contracts'] });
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

describe('requests', () => {
  const body = { clientKey: 'key-00001', section: 'gov_contracts', kind: 'ask', title: 'Need the dossier answers', body: '3 questions on step 6' };
  it('create: strict input; an attached contract must be one you can see, and it rides along as context', async () => {
    expect((await request(app).post('/api/board/requests').set(board(OMOLOLA)).send({ ...body, title: 'x' })).status).toBe(400);
    expect((await request(app).post('/api/board/requests').set(board(OMOLOLA)).send({ ...body, admin: true })).status).toBe(400);
    mockGov.mockResolvedValue({ scope: 'member', contracts: [{ key: 'op:gov:1', title: 'Herriman' }] });
    expect((await request(app).post('/api/board/requests').set(board(OMOLOLA)).send({ ...body, recordRef: { type: 'gov_contract', key: 'op:gov:2' } })).status).toBe(403);
    expect(mockCreate).not.toHaveBeenCalled();
    mockCreate.mockResolvedValue(ROW);
    const r = await request(app).post('/api/board/requests').set(board(OMOLOLA)).send({ ...body, recordRef: { type: 'gov_contract', key: 'op:gov:1' } });
    expect(r.status).toBe(201); expect(r.body.id).toBe(ROW.id);
    expect(mockCreate.mock.calls[0][1].context).toEqual({ gov_contract: { key: 'op:gov:1', title: 'Herriman' } });
  });
  it('service refusals keep their status and message (403 section, 429 daily limit)', async () => {
    mockCreate.mockRejectedValue(new BoardRequestError(429, 'You have sent 5 requests in the last 24 hours.'));
    const r = await request(app).post('/api/board/requests').set(board(OMOLOLA)).send(body);
    expect(r.status).toBe(429); expect(r.body.error).toMatch(/5 requests/);
  });
  it('list: mine by default, queue for the approver; scope is checked', async () => {
    mockList.mockResolvedValue([ROW]);
    expect((await request(app).get('/api/board/requests').set(board(OMOLOLA))).body).toEqual({ requests: [ROW] });
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining(OMOLOLA), 'mine');
    await request(app).get('/api/board/requests?scope=queue').set(board(ALI));
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining(ALI), 'queue');
    expect((await request(app).get('/api/board/requests?scope=all').set(board(ALI))).status).toBe(400);
  });
  it('one request and a decision: ids and actions are checked before the service runs', async () => {
    expect((await request(app).get('/api/board/requests/not-a-uuid').set(board(ALI))).status).toBe(404);
    mockGet.mockResolvedValue(ROW);
    expect((await request(app).get(`/api/board/requests/${ROW.id}`).set(board(ALI))).body.id).toBe(ROW.id);
    expect((await request(app).post(`/api/board/requests/${ROW.id}/decision`).set(board(ALI)).send({ action: 'delete' })).status).toBe(400);
    mockDecide.mockResolvedValue({ ...ROW, status: 'approved', decided_by_email: 'ali@colaberry.com', decided_at: '2026-11-30T16:00:00.000Z' });
    const r = await request(app).post(`/api/board/requests/${ROW.id}/decision`).set(board(ALI)).send({ action: 'approve' });
    expect(r.status).toBe(200); expect(r.body.status).toBe('approved');
    expect(mockDecide).toHaveBeenCalledWith(expect.objectContaining(ALI), ROW.id, 'approve', null);
    mockDecide.mockRejectedValue(new BoardRequestError(403, 'Only Ali decides requests.'));
    expect((await request(app).post(`/api/board/requests/${ROW.id}/decision`).set(board(OMOLOLA)).send({ action: 'approve' })).status).toBe(403);
  });
});
