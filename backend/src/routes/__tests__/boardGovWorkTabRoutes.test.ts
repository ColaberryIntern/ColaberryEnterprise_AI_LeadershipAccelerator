jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAssigned = jest.fn(), mockSteps = jest.fn();
const mockStore: Array<{ p: string; record: any }> = [];
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
const mockEmitGov = jest.fn(async (..._a: unknown[]) => ({ outcome: 'posted' }));
jest.mock('../../services/board/ticketStore', () => ({ getTicket: async () => ({ todoId: 'T1', listId: 'L1', bucket: 'B' }) }));
jest.mock('../../services/factory/govBasecampRunner', () => ({ emitGovEvent: (...a: unknown[]) => mockEmitGov(...a) }));
jest.mock('../../services/board/govAssigned', () => ({ assignedGovProjects: (...a: unknown[]) => mockAssigned(...a) }));
// The store, in memory, with the real one's idempotency (one record per contract and tab; the first instructions are kept).
jest.mock('../../services/board/govWorkTabStore', () => ({
  contractSteps: (...a: unknown[]) => mockSteps(...a),
  openedTabs: async (p: string) => mockStore.filter((x) => x.p === p).map((x) => x.record),
  openTab: async (p: string, tab: string, by: string, instructions: string) => {
    const hit = mockStore.find((x) => x.p === p && x.record.tab === tab);
    if (hit) return { record: hit.record, created: false };
    const record = { id: 'rec-' + (mockStore.length + 1), tab, openedBy: by.toLowerCase(), openedAt: '2026-12-08T15:40:00.000Z', instructions };
    mockStore.push({ p, record });
    return { record, created: true };
  },
}));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { resetGovLiveEventsForTests } from '../../services/factory/govLiveEvents';

/** GV2.1: a contract's work tabs, for its assigned intern and the gov decider only. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const P = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: true };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, govProjects: [] as string[] };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true, govProjects: [P] };
const MINE = { ...base, email: 'omolola@gmail.com', isApprover: false, govProjects: [P] };
const THEIRS = { ...base, email: 'obi@gmail.com', isApprover: false, govProjects: [OTHER] };
const REVIEWER = { ...base, email: 'akiwam@gmail.com', isApprover: false, govProjects: [P] }; // a member, but not assigned
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const steps = (verified: string[]) => ['STORY-P1', 'STORY-P2', 'STORY-P3', 'STORY-P4', 'STORY-P5', 'STORY-P6', 'STORY-P7', 'STORY-P8']
  .map((id) => ({ storyId: id, title: id, verified: verified.includes(id) }));
const url = (p = P) => `/api/board/gov/contracts/${p}/work-tabs`;

let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); resetGovLiveEventsForTests(); mockStore.length = 0; setBoardReady(true); delete process.env.GOV_DECIDERS;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockAssigned.mockImplementation(async (email: string, ids: string[]) => (email === 'omolola@gmail.com' ? ids.filter((i) => i === P) : []));
  mockSteps.mockResolvedValue({ title: 'City of Herriman ERP', steps: steps([]) });
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('GET work-tabs', () => {
  it('the assigned intern sees three tabs: Orient open, the rest locked with why', async () => {
    const r = await request(app).get(url()).set(as(MINE));
    expect(r.status).toBe(200);
    expect(r.body.title).toBe('City of Herriman ERP');
    expect(r.body.tabs.map((t: any) => t.state)).toEqual(['open', 'locked', 'locked']);
    expect(r.body.tabs[1].lockedReason).toContain("Opens when Orient's steps verify");
  });
  it('Ali (the decider) reads any contract, assigned or not', async () => {
    expect((await request(app).get(url()).set(as(ALI))).status).toBe(200);
  });
  it('another intern 403; a member who is not assigned 403; Kes 403; no sign-in 401; nothing read', async () => {
    for (const who of [THEIRS, REVIEWER, KES]) {
      const r = await request(app).get(url()).set(as(who));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotYourContract');
    }
    expect((await request(app).get(url())).status).toBe(401);
    expect(mockSteps).not.toHaveBeenCalled();
  });
  it('400 on a malformed id; 404 when the project is not on file; 500 (logged) when the store fails', async () => {
    expect((await request(app).get(url('not-a-uuid')).set(as(ALI))).status).toBe(400);
    mockSteps.mockResolvedValueOnce(null);
    expect((await request(app).get(url()).set(as(ALI))).status).toBe(404);
    mockSteps.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    expect((await request(app).get(url()).set(as(ALI))).status).toBe(500);
    expect(errSpy.mock.calls.some((c) => /board_gov_work_tabs_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  });
  it('the access check failing (database) is a 500, never a pass', async () => {
    mockAssigned.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(url()).set(as(MINE))).status).toBe(500);
    expect(mockSteps).not.toHaveBeenCalled();
  });
});

describe('POST work-tabs/:tab/open', () => {
  it('Draft cannot open before Orient verifies (409 with the reason); nothing recorded', async () => {
    const r = await request(app).post(url() + '/draft/open').set(as(MINE));
    expect(r.status).toBe(409); expect(r.body.error_class).toBe('TabLocked'); expect(r.body.error).toContain('P1 is not verified yet');
    expect(mockStore).toHaveLength(0);
  });
  it('opening twice returns the same tab record (201 then 200), with the same instructions', async () => {
    const a = await request(app).post(url() + '/orient/open').set(as(MINE));
    const b = await request(app).post(url() + '/orient/open').set(as(MINE));
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    expect(a.body.already_open).toBe(false); expect(b.body.already_open).toBe(true);
    expect(b.body.record).toEqual(a.body.record);
    expect(a.body.record.instructions).toContain('Gov contract work tab 1 of 3: Orient (P1-P2) for "City of Herriman ERP"');
    expect(a.body.record.openedAtCt).toBe('Dec 8, 9:40 AM CT');
    expect(mockStore).toHaveLength(1);
    const g = await request(app).get(url()).set(as(MINE));
    expect(g.body.tabs[0].opened.id).toBe(a.body.record.id); expect(g.body.tabs[0].instructions).toBe(a.body.record.instructions);
  });
  it('once Orient verifies, Draft opens', async () => {
    mockSteps.mockResolvedValue({ title: 'C', steps: steps(['STORY-P1', 'STORY-P2']) });
    const r = await request(app).post(url() + '/draft/open').set(as(MINE));
    expect(r.status).toBe(201); expect(r.body.tab.state).toBe('open'); expect(r.body.record.tab).toBe('draft');
  });
  it('an intern cannot open another intern\'s contract tab (403, nothing recorded)', async () => {
    const r = await request(app).post(url() + '/orient/open').set(as(THEIRS));
    expect(r.status).toBe(403); expect(mockStore).toHaveLength(0);
  });
  it('400 on an unknown tab (P8 is not a tab)', async () => {
    for (const t of ['submit', 'p8', 'ORIENT']) expect((await request(app).post(url() + `/${t}/open`).set(as(MINE))).status).toBe(400);
  });
});

describe('GV3.3 phase_end call site: the work-tab read', () => {
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  it('Orient verified: ONE phase_end for orient, and a second read does not emit it again', async () => {
    mockSteps.mockResolvedValue({ title: 'City of Herriman ERP', steps: steps(['STORY-P1', 'STORY-P2']) });
    expect((await request(app).get(url()).set(as(MINE))).status).toBe(200);
    await settle();
    expect((await request(app).get(url()).set(as(ALI))).status).toBe(200);
    await settle();
    expect(mockEmitGov).toHaveBeenCalledTimes(1);
    expect(mockEmitGov).toHaveBeenCalledWith(expect.objectContaining({ type: 'phase_end', projectId: P, contractTitle: 'City of Herriman ERP', phase: 'orient' }));
  });
  it('nothing verified: no event', async () => {
    expect((await request(app).get(url()).set(as(MINE))).status).toBe(200);
    await settle();
    expect(mockEmitGov).not.toHaveBeenCalled();
  });
});
