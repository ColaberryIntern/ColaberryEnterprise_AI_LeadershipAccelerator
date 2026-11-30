jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockMint = jest.fn(), mockExchange = jest.fn(), mockRevoke = jest.fn();
const mockGov = jest.fn(), mockCreate = jest.fn(), mockList = jest.fn(), mockGet = jest.fn(), mockDecide = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), mintHandoffCode: (...a: unknown[]) => mockMint(...a),
  exchangeHandoffCode: (...a: unknown[]) => mockExchange(...a), sqlBoardSessionStore: { revokeSession: (...a: unknown[]) => mockRevoke(...a) },
}));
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
import router, { setBoardReady, webEmail } from '../boardRoutes';
import { BoardRequestError } from '../../services/board/boardRequestService';

/** Tab Board API through real Express routing (services mocked). Gov Contracts pilot, CC-20261130-u0st. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); }); // stands in for adminRoutes below

const STATE = 'a'.repeat(48), CODE = 'b'.repeat(64);
const OMOLOLA = { email: 'omolola@gmail.com', name: 'Omolola', known: true, isApprover: false, sections: [], govMember: true };
const ALI = { email: 'ali@colaberry.com', name: 'Ali', known: true, isApprover: true, sections: ['gov_contracts', 'program'], govMember: false };
const ROW = { id: '11111111-1111-4111-8111-111111111111', requester_email: 'omolola@gmail.com', requester_name: 'Omolola', section: 'gov_contracts', kind: 'ask',
  title: 'Need the dossier answers', body: '3 questions', record_ref: null, context: null, status: 'open', decided_by_email: null, decided_at: null,
  decision_note: null, created_at: '2026-11-30T15:00:00.000Z', updated_at: '2026-11-30T15:00:00.000Z' };
const board = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer board.token.x' }; };
const web = (payload: object) => ({ Authorization: 'Bearer ' + jwt.sign(payload, 'test-secret') });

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
    expect((await request(app).post('/api/board/session/exchange').send({ code: CODE, state: STATE })).status).toBe(503);
  });
  it('an unknown board path is a 404 here, never a fall-through into the admin routes', async () => {
    const r = await request(app).get('/api/board/nope').set(board(OMOLOLA));
    expect(r.status).toBe(404);
  });
});

describe('sign-in', () => {
  it('handoff: needs a web sign-in (participant or admin); a read-only View-as or a board token cannot mint a code', async () => {
    mockMint.mockResolvedValue(CODE);
    expect((await request(app).post('/api/board/session/handoff').send({ state: STATE })).status).toBe(401);
    expect((await request(app).post('/api/board/session/handoff').set(web({ role: 'participant', email: 'X@Y.com', read_only: true })).send({ state: STATE })).status).toBe(401);
    expect((await request(app).post('/api/board/session/handoff').set(web({ role: 'board', email: 'x@y.com' })).send({ state: STATE })).status).toBe(401);
    expect((await request(app).post('/api/board/session/handoff').set(web({ role: 'participant', email: 'x@y.com' })).send({ state: 'nothex' })).status).toBe(400);
    const r = await request(app).post('/api/board/session/handoff').set(web({ role: 'participant', email: 'Omolola@Gmail.com' })).send({ state: STATE });
    expect(r.status).toBe(200); expect(r.body).toEqual({ code: CODE });
    expect(mockMint).toHaveBeenCalledWith('omolola@gmail.com', STATE);
    expect(webEmail(jwt.sign({ role: 'super_admin', email: 'ali@colaberry.com' }, 'test-secret'))).toBe('ali@colaberry.com');
    expect(webEmail(jwt.sign({ role: 'participant', email: 'a@b.c', impersonated_by: 'ali' }, 'test-secret'))).toBeNull();
  });
  it('exchange: malformed is 400, refused is 401, good returns the token', async () => {
    expect((await request(app).post('/api/board/session/exchange').send({ code: 'x', state: STATE })).status).toBe(400);
    expect((await request(app).post('/api/board/session/exchange').send({ code: CODE, state: STATE, extra: 1 })).status).toBe(400);
    mockExchange.mockResolvedValue(null);
    expect((await request(app).post('/api/board/session/exchange').send({ code: CODE, state: STATE })).status).toBe(401);
    mockExchange.mockResolvedValue({ token: 't.t.t', email: 'omolola@gmail.com', expiresAt: '2026-12-30T00:00:00.000Z' });
    const r = await request(app).post('/api/board/session/exchange').send({ code: CODE, state: STATE });
    expect(r.status).toBe(200); expect(r.body.token).toBe('t.t.t');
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
