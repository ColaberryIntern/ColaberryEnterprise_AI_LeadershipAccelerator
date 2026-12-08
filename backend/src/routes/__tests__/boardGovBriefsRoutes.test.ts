jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAssigned = jest.fn(), mockLoad = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govAssigned', () => ({ assignedGovProjects: (...a: unknown[]) => mockAssigned(...a) }));
jest.mock('../../services/board/govBriefsLoad', () => ({ loadGovBriefModel: (...a: unknown[]) => mockLoad(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { buildInternBrief, buildAliBrief, buildSharathBrief } from '../../services/board/govBriefs';

/** GV3.1: the Brief buttons' route. Who may press which Brief; every refusal is a 403 before anything is read. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const P = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const base = { name: 'x', known: true, sections: [] as string[], agentDomains: [] as string[], govMember: true, isApprover: false };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, sections: ['gov_contracts', 'program'], govProjects: [P] };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true, govProjects: [P], govTeam: true };
const SHARATH = { ...base, email: 'sharath@colaberry.com', sections: ['dashboard', 'gov_contracts'], govMember: false, govProjects: [] as string[], govTeam: true };
const MINE = { ...base, email: 'omolola@gmail.com', govProjects: [P] };
const THEIRS = { ...base, email: 'obi@gmail.com', govProjects: [OTHER] };
const REVIEWER = { ...base, email: 'akiwam@gmail.com', govProjects: [P] };
const STRANGER = { ...base, email: 'nobody@gmail.com', govMember: false, govProjects: [] as string[] };
const as = (w: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: w.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(w); return { Authorization: 'Bearer b.t.x' }; };
const NOW = Date.parse('2026-12-08T15:40:00Z');
const url = (q: string) => `/api/board/gov/brief?${q}`;

let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); delete process.env.GOV_DECIDERS;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockAssigned.mockImplementation(async (email: string, ids: string[]) => (email === 'omolola@gmail.com' ? ids.filter((i) => i === P) : []));
  mockLoad.mockImplementation(async (kind: string) => ({ status: 'ok', model: kind === 'ali' ? buildAliBrief({ contracts: [], packages: [], bids: [] }, NOW)
    : kind === 'sharath' ? buildSharathBrief({ generatedAt: '', generatedAtCt: '', week: { from: '', to: '' }, needs: [], packages: [], filings: [], results: [], problems: [] }, NOW)
      : buildInternBrief('O', [], NOW) }));
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('GET /api/board/gov/brief', () => {
  it('intern: any gov member gets their OWN brief (the loader gets the caller, never another person)', async () => {
    const r = await request(app).get(url('kind=intern')).set(as(MINE));
    expect(r.status).toBe(200); expect(r.body.kind).toBe('intern');
    expect(mockLoad).toHaveBeenCalledWith('intern', expect.objectContaining({ email: 'omolola@gmail.com' }), null);
  });
  it('intern: someone on no gov contract is a 403, nothing read', async () => {
    const r = await request(app).get(url('kind=intern')).set(as(STRANGER));
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotAGovMember'); expect(mockLoad).not.toHaveBeenCalled();
  });
  it("sharath: the gov_proposals holder and Ali; an intern and Kes are 403", async () => {
    expect((await request(app).get(url('kind=sharath')).set(as(SHARATH))).status).toBe(200);
    expect((await request(app).get(url('kind=sharath')).set(as(ALI))).status).toBe(200);
    for (const w of [MINE, KES]) {
      const r = await request(app).get(url('kind=sharath')).set(as(w));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotGovProposals');
    }
  });
  it("ali: Ali only (GOV_DECIDERS); Kes, Sharath and an intern are 403", async () => {
    expect((await request(app).get(url('kind=ali')).set(as(ALI))).status).toBe(200);
    for (const w of [KES, SHARATH, MINE]) {
      const r = await request(app).get(url('kind=ali')).set(as(w));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotAGovDecider');
    }
    process.env.GOV_DECIDERS = 'kes@colaberry.com';
    expect((await request(app).get(url('kind=ali')).set(as(ALI))).status).toBe(403);
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });
  it('contract: the assigned intern, Sharath, Ali; another intern, a member who is not assigned, Kes: 403', async () => {
    for (const w of [MINE, SHARATH, ALI]) expect((await request(app).get(url(`kind=contract&projectId=${P}`)).set(as(w))).status).toBe(200);
    for (const w of [THEIRS, REVIEWER, KES]) {
      const r = await request(app).get(url(`kind=contract&projectId=${P}`)).set(as(w));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotYourContract');
    }
    expect(mockLoad).toHaveBeenCalledTimes(3);
  });
  it('400: unknown kind, a bad id, projectId missing for contract or given for another kind, extra params', async () => {
    for (const q of ['kind=boss', 'kind=contract', `kind=contract&projectId=nope`, `kind=intern&projectId=${P}`, 'kind=intern&x=1', '']) {
      const r = await request(app).get(url(q)).set(as(ALI));
      expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError');
    }
    expect(mockLoad).not.toHaveBeenCalled();
  });
  it('401 without sign-in; 404 no such contract; 503 no workspace; 500 logged when loading fails; access check failing is 500', async () => {
    expect((await request(app).get(url('kind=intern'))).status).toBe(401);
    mockLoad.mockResolvedValueOnce({ status: 'not_found' });
    expect((await request(app).get(url(`kind=contract&projectId=${P}`)).set(as(ALI))).status).toBe(404);
    mockLoad.mockResolvedValueOnce({ status: 'unavailable' });
    expect((await request(app).get(url('kind=sharath')).set(as(SHARATH))).status).toBe(503);
    mockLoad.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    expect((await request(app).get(url('kind=intern')).set(as(MINE))).status).toBe(500);
    expect(errSpy.mock.calls.some((c) => /board_gov_brief_kind_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
    mockAssigned.mockRejectedValueOnce(new Error('db'));
    expect((await request(app).get(url(`kind=contract&projectId=${P}`)).set(as(MINE))).status).toBe(500);
  });
  it('pressed twice: the same answer (read only)', async () => {
    const a = await request(app).get(url('kind=intern')).set(as(MINE)), b = await request(app).get(url('kind=intern')).set(as(MINE));
    expect(a.body).toEqual(b.body);
  });
  it('the existing per-contract Brief route is not shadowed', async () => {
    const r = await request(app).get(`/api/board/gov/${P}/brief`).set(as(STRANGER));
    expect(r.status).toBe(404); // requireGovProject's own answer, not this router's 400
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
