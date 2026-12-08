jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));

import express from 'express';
import request from 'supertest';
import boardRouter, { setBoardReady } from '../boardRoutes';
import { officeAgentRoutes, type AgentRouteDeps } from '../board/boardOfficeAgentRoutes';
import type { BoardIdentity } from '../../services/board/boardIdentity';
import { STUCK_MS, type ClaimRow, type CorySendStore } from '../../services/board/officeCory';

/** WC1.3: the office AI agents routes. Cory's run/claim logic is tested in officeCory.test.ts. */
const base: BoardIdentity = { email: 'x@colaberry.com', name: 'x', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
const OWNER = { ...base, email: 'ali@colaberry.com', isApprover: true, staff: true };
const STAFF = { ...base, email: 'farhat@colaberry.com', staff: true };
const INTERN = { ...base, email: 'omolola@gmail.com', agentDomains: ['sales'] };
const STUDENT = { ...base, email: 'stu@gmail.com', known: false };
const ID = '11111111-1111-4111-8111-111111111111', MAYA = '22222222-2222-4222-8222-222222222222';

const rows = new Map<string, ClaimRow>();
const store: CorySendStore = {
  async claim(id, email) { if (rows.has(id)) return false; rows.set(id, { email, reply: null, error: null, createdAt: Date.now() }); return true; },
  async get(id) { return rows.get(id) ?? null; },
  async settle(id, reply, error) { const r = rows.get(id); if (r) rows.set(id, { ...r, reply, error }); },
  async release(id) { rows.delete(id); },
};
const run = jest.fn(async (c: string) => ({ message: 'Cory: ' + c }));
const mayaDesk = jest.fn(async (): Promise<{ onDuty: boolean; enrollmentId: string | null }> => ({ onDuty: true, enrollmentId: MAYA }));
const openMaya = jest.fn(async (..._a: unknown[]) => ({ roomId: 'room-maya' }));
const delivered = jest.fn(async () => [] as { id: string; domainKey: string; title: string }[]);
const deps: AgentRouteDeps = { agents: { mayaDesk, delivered, env: {} }, cory: { store, run, timeoutMs: 50, sleep: async () => undefined }, openMaya };
const app = (who: BoardIdentity) => {
  const a = express(); a.use(express.json());
  a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
  a.use(officeAgentRoutes(deps));
  return a;
};
let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); rows.clear(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('auth', () => {
  it('401 without a board sign-in on every route (through the real board router)', async () => {
    const a = express(); a.use(express.json()); a.use(boardRouter);
    expect((await request(a).get('/api/board/office/agents')).status).toBe(401);
    expect((await request(a).post('/api/board/office/cory').send({ command: 'x', clientId: ID })).status).toBe(401);
    expect((await request(a).post('/api/board/office/agents/maya/open')).status).toBe(401);
  });
  it('403 for a student-only sign-in', async () => {
    expect((await request(app(STUDENT)).get('/api/board/office/agents')).status).toBe(403);
    expect((await request(app(STUDENT)).post('/api/board/office/agents/maya/open')).status).toBe(403);
  });
});

describe('GET /api/board/office/agents', () => {
  it('the owner can chat with Cory; staff and interns see Cory without Chat; Maya on duty has Chat', async () => {
    const own = (await request(app(OWNER)).get('/api/board/office/agents')).body.agents;
    expect(own.map((a: { key: string }) => a.key)).toEqual(['cory', 'maya', 'inboxgenius']);
    expect(own[0]).toMatchObject({ chat: true, note: null }); expect(own[1]).toMatchObject({ chat: true });
    for (const who of [STAFF, INTERN]) {
      const ag = (await request(app(who)).get('/api/board/office/agents')).body.agents;
      expect(ag[0]).toMatchObject({ key: 'cory', chat: false }); expect(ag[0].note).toMatch(/Ali/);
    }
  });
  it('Maya off duty: no Chat, "Back soon"; her desk lookup failing never empties the group', async () => {
    mayaDesk.mockResolvedValueOnce({ onDuty: false, enrollmentId: null });
    expect((await request(app(STAFF)).get('/api/board/office/agents')).body.agents[1]).toMatchObject({ chat: false, note: 'Back soon.' });
    mayaDesk.mockRejectedValueOnce(new TypeError('desk down'));
    const r = await request(app(STAFF)).get('/api/board/office/agents');
    expect(r.status).toBe(200); expect(r.body.agents[1]).toMatchObject({ chat: false, note: 'Could not check on Maya just now.' });
  });
});

describe('WC1.4: InboxGenius and department agents through the route', () => {
  it('delivered agents arrive with "Chat coming"; the notice is null; a read failure is a 200 with Cory and Maya and the notice', async () => {
    delivered.mockResolvedValueOnce([{ id: 'd1', domainKey: 'sales', title: 'Lead drafter' }]);
    const ok = await request(app(INTERN)).get('/api/board/office/agents');
    expect(ok.status).toBe(200); expect(ok.body.notice).toBeNull();
    expect(ok.body.agents.at(-1)).toMatchObject({ key: 'dept-d1', chat: false, note: 'Chat coming' });
    delivered.mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'SequelizeDatabaseError' }));
    const bad = await request(app(STAFF)).get('/api/board/office/agents');
    expect(bad.status).toBe(200); expect(bad.body.agents.map((a: { key: string }) => a.key)).toEqual(['cory', 'maya', 'inboxgenius']);
    expect(bad.body.notice).toMatch(/could not be read/);
  });
});

describe('POST /api/board/office/agents/maya/open', () => {
  it('opens the DM with her desk; twice gives the same room', async () => {
    const a = await request(app(STAFF)).post('/api/board/office/agents/maya/open');
    const b = await request(app(STAFF)).post('/api/board/office/agents/maya/open');
    expect(a.body).toEqual({ roomId: 'room-maya' }); expect(b.body).toEqual(a.body);
    expect(openMaya.mock.calls[0][1]).toBe(MAYA);
  });
  it('off duty → 409 and nothing opened; a DmError → 400; no portal account → 409', async () => {
    mayaDesk.mockResolvedValueOnce({ onDuty: false, enrollmentId: null });
    expect((await request(app(STAFF)).post('/api/board/office/agents/maya/open')).status).toBe(409);
    expect(openMaya).not.toHaveBeenCalled();
    openMaya.mockRejectedValueOnce(Object.assign(new Error('Invalid recipient'), { name: 'DmError' }));
    expect((await request(app(STAFF)).post('/api/board/office/agents/maya/open')).status).toBe(400);
    const { MessageRefused } = await import('../../services/board/boardOnline');
    openMaya.mockRejectedValueOnce(new MessageRefused('no account', 409));
    expect((await request(app(STAFF)).post('/api/board/office/agents/maya/open')).status).toBe(409);
  });
});

describe('Cory', () => {
  it('403 for anyone but the owner; nothing runs', async () => {
    for (const who of [STAFF, INTERN]) {
      expect((await request(app(who)).post('/api/board/office/cory').send({ command: 'hi', clientId: ID })).status).toBe(403);
      expect((await request(app(who)).get('/api/board/office/cory/' + ID)).status).toBe(403);
    }
    expect(run).not.toHaveBeenCalled();
  });
  it('400 on a missing, empty, oversize or padded body', async () => {
    for (const body of [{}, { command: '', clientId: ID }, { command: 'x'.repeat(2001), clientId: ID }, { command: 'x', clientId: 'nope' }, { command: 'x', clientId: ID, admin: true }]) {
      expect((await request(app(OWNER)).post('/api/board/office/cory').send(body)).status).toBe(400);
    }
    expect(run).not.toHaveBeenCalled();
  });
  it('200 done; the same client id again is the stored reply (one run); the poll returns it', async () => {
    const a = await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'my day', clientId: ID });
    expect(a.status).toBe(200); expect(a.body).toEqual({ state: 'done', reply: { message: 'Cory: my day' }, duplicate: false });
    const b = await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'my day', clientId: ID });
    expect(b.body).toEqual({ state: 'done', reply: { message: 'Cory: my day' }, duplicate: true });
    expect((await request(app(OWNER)).get('/api/board/office/cory/' + ID)).body.state).toBe('done');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('a slow command answers 202 working; a failure answers 502 with its class; an unknown id polls 404', async () => {
    run.mockImplementationOnce(() => new Promise(() => undefined));
    expect((await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'slow', clientId: ID })).status).toBe(202);
    run.mockRejectedValueOnce(new TypeError('engine bug'));
    const f = await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'x', clientId: '33333333-3333-4333-8333-333333333333' });
    expect(f.status).toBe(502); expect(f.body.error_class).toBe('TypeError');
    expect((await request(app(OWNER)).get('/api/board/office/cory/44444444-4444-4444-8444-444444444444')).status).toBe(404);
    expect((await request(app(OWNER)).get('/api/board/office/cory/not-a-uuid')).status).toBe(400);
  });
  it('the claim store down is a 503', async () => {
    const claim = store.claim; store.claim = async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); };
    try { expect((await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'x', clientId: ID })).status).toBe(503); } finally { store.claim = claim; }
  });
});

describe('hardening: validated responses, correlation ids, stuck claims', () => {
  const lines = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } }).filter(Boolean);
  it('echoes a valid X-Correlation-ID and puts it, with duration_ms, on the log line; a bad one is replaced', async () => {
    const cid = '55555555-5555-4555-8555-555555555555';
    const r = await request(app(OWNER)).post('/api/board/office/cory').set('X-Correlation-ID', cid).send({ command: 'hi', clientId: ID });
    expect(r.headers['x-correlation-id']).toBe(cid);
    const line = lines(logSpy).find((l) => l.event === 'board_office_cory');
    expect(line).toMatchObject({ correlation_id: cid, outcome: 'success', context: { state: 'done' } });
    expect(typeof line.duration_ms).toBe('number');
    const bad = await request(app(OWNER)).get('/api/board/office/agents').set('X-Correlation-ID', 'not-a-uuid');
    expect(bad.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('a Cory failure logs warn with its class and the correlation id; the reply text is never logged', async () => {
    run.mockRejectedValueOnce(new TypeError('engine bug'));
    await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'secret plan', clientId: ID });
    const all = [...lines(logSpy), ...lines(errSpy)];
    expect(all.find((l) => l.event === 'board_office_cory')).toMatchObject({ level: 'warn', error_class: 'TypeError' });
    expect(JSON.stringify(all)).not.toContain('secret plan');
    expect(all.every((l) => 'correlation_id' in l && 'duration_ms' in l)).toBe(true);
  });
  it('the Maya open response is validated: a malformed room from the DM service fails loud, never a bad 200', async () => {
    openMaya.mockResolvedValueOnce({ roomId: '' });
    expect((await request(app(STAFF)).post('/api/board/office/agents/maya/open')).status).toBe(500);
  });
  it('a claim stuck past STUCK_MS polls as 502 failed (CoryStuck), and the same id can be sent again', async () => {
    rows.set(ID, { email: OWNER.email, reply: null, error: null, createdAt: Date.now() - STUCK_MS - 5 });
    const p = await request(app(OWNER)).get('/api/board/office/cory/' + ID);
    expect(p.status).toBe(502); expect(p.body).toMatchObject({ state: 'failed', error_class: 'CoryStuck' });
    const again = await request(app(OWNER)).post('/api/board/office/cory').send({ command: 'retry', clientId: ID });
    expect(again.status).toBe(200); expect(run).toHaveBeenCalledTimes(1);
  });
});
