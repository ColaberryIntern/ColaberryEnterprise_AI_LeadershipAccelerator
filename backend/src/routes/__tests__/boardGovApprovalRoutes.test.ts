jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockGold = jest.fn(), mockEmit = jest.fn(), mockTitle = jest.fn();
const mockRows: any[] = [];
let mockListFails: Error | null = null;
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../middlewares/govProjectAccess', () => ({ requireGovProjectAccess: () => (_req: any, _res: any, next: any) => next() }));
// The store, in memory, with the real one's idempotency (one row per contract and step).
jest.mock('../../services/factory/govApprovalsStore', () => ({
  contractTitle: (...a: unknown[]) => mockTitle(...a),
  identityIdFor: async (email: string) => (email === 'ali@colaberry.com' ? 'pi-ali' : null),
  listApprovals: async (p: string) => { if (mockListFails) { const e = mockListFails; mockListFails = null; throw e; } return mockRows.filter((r) => r.projectId === p); },
  recordApproval: async (p: string, step: string, by: string, name: string) => {
    const hit = mockRows.find((r) => r.projectId === p && r.step === step);
    if (hit) return { record: hit, created: false };
    const r = { id: 'appr-' + (mockRows.length + 1), projectId: p, step, approvedBy: by, approverName: name, approvedAt: '2026-12-08T15:40:00.000Z' };
    mockRows.push(r); return { record: r, created: true };
  },
}));
jest.mock('../../services/board/govOnline', () => ({ govLeadEmails: async () => new Set(['sharath@colaberry.com']) }));
jest.mock('../../services/factory/govBasecampRunner', () => ({ emitGovEvent: (...a: unknown[]) => mockEmit(...a) }));
jest.mock('../../services/factory/proposal/govProposalReviewStore', () => ({ recordProjectGold: (...a: unknown[]) => mockGold(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';

/** GV2.3: the approval chain on the board: order, who, twice = the same record, the gold gate after Sharath, Basecamp once. */
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const P = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const base = { known: true, agentDomains: [] as string[], govMember: true };
const ALI = { ...base, name: 'Ali Muwwakkil', email: 'ali@colaberry.com', isApprover: true, govTeam: true, sections: ['program', 'gov_contracts'], govProjects: [] as string[] };
const SHARATH = { ...base, name: 'Sharath', email: 'sharath@colaberry.com', isApprover: false, govTeam: true, sections: ['gov_contracts'], govProjects: [] as string[] };
const KES = { ...base, name: 'Kes', email: 'kes@colaberry.com', isApprover: true, govTeam: true, sections: [], govProjects: [] as string[] };
const INTERN = { ...base, name: 'Omolola', email: 'omolola@gmail.com', isApprover: false, sections: [], govProjects: [P] };
const STRANGER = { ...base, name: 'Obi', email: 'obi@gmail.com', isApprover: false, sections: [], govProjects: [OTHER] };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const url = (p = P) => `/api/board/gov/contracts/${p}/approvals`;
const approve = (who: { email: string }, step: string, body: object = {}, p = P) => request(app).post(`${url(p)}/${step}`).set(as(who)).send(body);
const flush = () => new Promise((r) => setImmediate(r));
const pdf64 = Buffer.from('%PDF-1.4 receipt').toString('base64');

let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); mockRows.length = 0; mockListFails = null; setBoardReady(true); delete process.env.GOV_DECIDERS;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockTitle.mockImplementation(async (p: string) => (p === P || p === OTHER ? 'City of Herriman ERP' : null));
  mockGold.mockResolvedValue({ approved: ['technical'], skipped: [] });
  mockEmit.mockResolvedValue({ outcome: 'posted', writes: 1 });
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('GET the chain', () => {
  it('four steps, the turn is Ali\'s client email: only Ali has an Approve', async () => {
    const a = await request(app).get(url()).set(as(ALI));
    expect(a.status).toBe(200);
    expect(a.body.steps.map((s: any) => [s.step, s.state, s.canApprove])).toEqual([
      ['client_email', 'turn', true], ['facts_review', 'waiting', false], ['gold_gate', 'waiting', false], ['submitted', 'waiting', false]]);
    for (const who of [SHARATH, KES, INTERN]) expect((await request(app).get(url()).set(as(who))).body.steps.some((s: any) => s.canApprove)).toBe(false);
  });
  it('no sign-in 401; not on the contract 404; malformed id 404; unknown contract 404; store failure 500 (logged)', async () => {
    expect((await request(app).get(url())).status).toBe(401);
    expect((await request(app).get(url()).set(as(STRANGER))).status).toBe(404);
    expect((await request(app).get(url('nope')).set(as(ALI))).status).toBe(404);
    expect((await request(app).get(url('22222222-2222-4333-8444-555555555555')).set(as(ALI))).status).toBe(404);
    mockListFails = Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' });
    expect((await request(app).get(url()).set(as(ALI))).status).toBe(500);
    expect(errSpy.mock.calls.some((c) => /board_gov_approvals_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  });
});

describe('POST approve a step', () => {
  it('the whole chain: each step recorded once with who and when (Central), Basecamp told once per approval', async () => {
    const c = await approve(ALI, 'client_email');
    expect(c.status).toBe(201);
    expect(c.body.record).toMatchObject({ step: 'client_email', approvedBy: 'ali@colaberry.com', approverName: 'Ali Muwwakkil', approvedAtCt: 'Dec 8, 9:40 AM CT' });
    expect((await approve(SHARATH, 'facts_review')).status).toBe(201);
    expect((await approve(ALI, 'gold_gate')).status).toBe(201);
    expect(mockGold).toHaveBeenCalledWith(P, 'pi-ali', { isMasterAdmin: true });
    const s = await approve(ALI, 'submitted', { receipt: { name: 'receipt.pdf', base64: pdf64 }, packageSummary: { base64: pdf64 } });
    expect(s.status).toBe(201); expect(s.body.basecamp).toBe('emitted');
    expect(s.body.steps.every((x: any) => x.state === 'done')).toBe(true);
    await flush();
    const ev = mockEmit.mock.calls.map((x) => x[0]);
    expect(ev.map((e) => e.type + ':' + (e.what || ''))).toEqual(['approval_recorded:client_email', 'approval_recorded:facts_review', 'approval_recorded:gold_gate', 'submitted:']);
    expect(Buffer.isBuffer(ev[3].receipt.bytes)).toBe(true); expect(ev[3].receipt.name).toBe('receipt.pdf');
  });
  it('wrong approver 403 (Sharath on Ali\'s step, Ali on the facts review, Kes, an intern): nothing recorded', async () => {
    expect((await approve(SHARATH, 'client_email')).body.error_class).toBe('NotYourApproval');
    expect((await approve(KES, 'client_email')).status).toBe(403);
    expect((await approve(INTERN, 'client_email')).status).toBe(403);
    await approve(ALI, 'client_email');
    expect((await approve(ALI, 'facts_review')).status).toBe(403);
    expect(mockRows.map((r) => r.step)).toEqual(['client_email']);
  });
  it('out of order 409: the gold gate before Sharath\'s facts review is refused and the package gold gate is never given', async () => {
    expect((await approve(SHARATH, 'facts_review')).status).toBe(409);
    await approve(ALI, 'client_email');
    const g = await approve(ALI, 'gold_gate');
    expect(g.status).toBe(409); expect(g.body).toMatchObject({ error_class: 'OutOfOrder', missing: ['facts_review'] });
    expect(mockGold).not.toHaveBeenCalled();
  });
  it('twice: 200 with the SAME record, and Basecamp is not told again', async () => {
    const a = await approve(ALI, 'client_email');
    const b = await approve(ALI, 'client_email');
    await flush();
    expect(b.status).toBe(200); expect(b.body.already).toBe(true); expect(b.body.record).toEqual(a.body.record);
    expect(mockRows).toHaveLength(1); expect(mockEmit).toHaveBeenCalledTimes(1);
  });
  it('the package gold gate not passing: 409 GoldNotPassed, step 3 not recorded', async () => {
    mockGold.mockResolvedValueOnce({ approved: [], skipped: [{ docKey: 'technical', reason: 'separation_of_duties' }] });
    await approve(ALI, 'client_email'); await approve(SHARATH, 'facts_review');
    const g = await approve(ALI, 'gold_gate');
    expect(g.status).toBe(409); expect(g.body.error_class).toBe('GoldNotPassed');
    expect(mockRows.map((r) => r.step)).toEqual(['client_email', 'facts_review']);
  });
  it('Basecamp down never undoes an approval', async () => {
    mockEmit.mockRejectedValue(Object.assign(new Error('Basecamp 503'), { name: 'UpstreamUnavailable' }));
    expect((await approve(ALI, 'client_email')).status).toBe(201);
    await flush();
    expect(mockRows).toHaveLength(1);
  });
  it('400: an unknown step, PDFs on a non-submitted step, one PDF without the other, a non-PDF, an unknown field', async () => {
    expect((await approve(ALI, 'contract')).status).toBe(400);
    expect((await approve(ALI, 'client_email', { receipt: { base64: pdf64 }, packageSummary: { base64: pdf64 } })).status).toBe(400);
    expect((await approve(ALI, 'submitted', { receipt: { base64: pdf64 } })).status).toBe(400);
    expect((await approve(ALI, 'submitted', { receipt: { base64: Buffer.from('<html>').toString('base64') }, packageSummary: { base64: pdf64 } })).status).toBe(400);
    expect((await approve(ALI, 'client_email', { approve: true })).status).toBe(400);
    expect(mockRows).toHaveLength(0);
  });
  it('a store failure is a 500 (logged), never a recorded approval', async () => {
    mockListFails = Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' });
    expect((await approve(ALI, 'client_email')).status).toBe(500);
    expect(errSpy.mock.calls.some((c) => /board_gov_approve_failed/.test(String(c[0])))).toBe(true);
    expect(mockRows).toHaveLength(0);
  });
});
