jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockDetail = jest.fn(), mockHandoff = jest.fn();
const mockReplies = jest.fn(), mockLast = jest.fn(), mockAllReqs = jest.fn();
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAll = jest.fn(), mockGovLines = jest.fn(), mockNeeds = jest.fn(), mockNamesFor = jest.fn();
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async (ids: string[]) => { mockNamesFor(ids); return (id: string) => ({ 'om-b': 'Bea Builder' } as Record<string, string>)[id]; } }));
const seen: Array<{ name: string; admin: unknown; params: unknown }> = [];
const fakeHandler = (name: string) => (req: any, res: any) => { seen.push({ name, admin: req.admin, params: req.params }); res.json({ handled: name }); };
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGovLines(...a) }));
jest.mock('../../services/agentDomain/agentChangeRequestService', () => ({ listAllChangeRequests: (...a: unknown[]) => mockAll(...a) }));
jest.mock('../../models/AgentDomainToolRequestDetail', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockDetail(...a) } }));
jest.mock('../../services/agentDomain/toolBuildHandoff', () => ({ prepareToolBuildHandoff: (...a: unknown[]) => mockHandoff(...a), requestDeps: () => ({ r: 1 }) }));
jest.mock('../../services/ops/toolBuildHandoffTicket', () => ({ ticketDeps: () => ({ t: 1 }) }));
jest.mock('../../services/board/boardAllRequests', () => ({ loadAllRequests: (...a: unknown[]) => mockAllReqs(...a) }));
jest.mock('../../services/board/boardReplies', () => ({ loadRepliesWaiting: (...a: unknown[]) => mockReplies(...a), loadLastMessages: (...a: unknown[]) => mockLast(...a) }));
jest.mock('../../services/factory/proposal/collectProjectNeeds', () => ({ collectProjectNeeds: (...a: unknown[]) => mockNeeds(...a) }));
jest.mock('../../controllers/agentChangeRequestController', () => ({
  handleDecideChangeRequest: fakeHandler('decide_change'), handleFileChangeRequest: fakeHandler('file'), handleListMyChangeRequests: fakeHandler('mine') }));
jest.mock('../../controllers/toolRequestDecisionController', () => ({ handleDecideToolRequest: fakeHandler('decide_tool'), handleListToolRequestDecisions: fakeHandler('decisions') }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { buildQueue, STALE_HOURS } from '../../services/board/boardQueue';

/** TB1.4: the approver queue and the decide verbs, through the real board router (CC-20261130-u0st). */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const base = { name: 'x', known: true, sections: [], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true };
const OWNER_NOT_APPROVER = { ...base, email: 'owner@x.com', isApprover: false, sections: ['gov_contracts', 'program'] };
const BUILDER = { ...base, email: 'builder@x.com', isApprover: false, agentDomains: ['admissions'] };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const RID = '55555555-5555-4555-8555-555555555555', P1 = '66666666-6666-4666-8666-666666666666';
const NOW = Date.parse('2026-11-30T18:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

let errSpy: jest.SpyInstance, warnSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); seen.length = 0; setBoardReady(true);
  mockReplies.mockResolvedValue([]); mockLast.mockResolvedValue(new Map()); mockAllReqs.mockResolvedValue([]);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { errSpy.mockRestore(); warnSpy.mockRestore(); });

describe('buildQueue (pure): stale first, then oldest; unknown age last', () => {
  const item = (id: string, h: number | null) => ({ kind: 'tool' as const, id, title: id, from: 'x', context: 'c', waitingSince: h == null ? null : hoursAgo(h), decide: '/d' });
  it(`flags ${STALE_HOURS} h and older as stale and puts them on top`, () => {
    const q = buildQueue([item('fresh', 2), item('unknown', null), item('old', 72), item('edge', 48), item('mid', 30)], NOW);
    expect(q.items.map((i) => [i.id, i.stale])).toEqual([['old', true], ['edge', true], ['mid', false], ['fresh', false], ['unknown', false]]);
    expect(q.staleCount).toBe(2); expect(q.elsewhere.length).toBeGreaterThan(0);
  });
  it('empty in, empty out', () => { expect(buildQueue([], NOW)).toMatchObject({ items: [], staleCount: 0 }); });
});

describe('GET /api/board/queue: approvers only, across the existing queues', () => {
  it('lists submitted tool and change requests plus gov approval/pricing needs (never intern facts)', async () => {
    mockAll.mockResolvedValue([
      { id: RID, kind: 'tool', title: 'Need a CRM read tool', domain_key: 'admissions', requested_by_identity: 'om-b', requested_at: new Date(Date.now() - 50 * 3_600_000).toISOString() },
      { id: 'c2', kind: 'change', title: 'Rename a field', domain_key: 'sales', requested_by_identity: 'om-c', requested_at: new Date().toISOString() }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ title: 'Herriman', deliveryProjectId: P1, updatedAt: null }] });
    mockNeeds.mockResolvedValue([
      { kind: 'approval', key: 'gold:go', ask: 'Go / no-go', why: '', usedIn: [], format: '', blocking: 'fatal' },
      { kind: 'fact', key: 'fact:pricing:rate', ask: 'Hourly rate', why: '', usedIn: [], format: '', blocking: 'score' },
      { kind: 'fact', key: 'fact:staff', ask: 'Staff count', why: '', usedIn: [], format: '', blocking: 'score' }]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(mockAll).toHaveBeenCalledWith(expect.anything(), 'submitted');
    expect(r.body.items.map((i: any) => i.kind)).toEqual(['tool', 'change', 'gov_need', 'gov_need']);
    // Who asked: named when on record (one lookup for everyone); a gov need comes from a contract, so it has no person.
    expect(mockNamesFor).toHaveBeenCalledTimes(1); expect(mockNamesFor).toHaveBeenCalledWith(['om-b', 'om-c']);
    expect(r.body.replies).toEqual([]);
    expect(r.body.items.map((i: any) => i.fromName)).toEqual(['Bea Builder', undefined, undefined, undefined]);
    expect(r.body.items[0]).toMatchObject({ stale: true, decide: `/queue/tool/${RID}/decide` });
    expect(r.body.items.map((i: any) => i.title)).not.toContain('Staff count');
    expect(r.body.staleCount).toBe(1);
  });
  it('replies: a decided request the requester answered is listed with their name; a pending card carries who wrote last', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'change', title: 'Rename a field', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockLast.mockResolvedValue(new Map([[RID, { by: 'requester', at: hoursAgo(0) }]]));
    mockReplies.mockResolvedValue([{ kind: 'change', id: 'd1', title: 'Sales list empty', from: 'om-b', context: 'agent domain sales', status: 'declined', repliedAt: hoursAgo(2) }]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(mockLast).toHaveBeenCalledWith(new Map([[RID, 'om-b']]));
    expect(r.body.items[0].lastMessage).toEqual({ by: 'requester', at: hoursAgo(0) });
    expect(r.body.replies).toEqual([{ kind: 'change', id: 'd1', title: 'Sales list empty', from: 'om-b', fromName: 'Bea Builder',
      context: 'agent domain sales', status: 'declined', repliedAt: hoursAgo(2) }]);
  });
  it('all intern requests: every stage listed with the requester name and who wrote last; one name lookup for everyone', async () => {
    mockAll.mockResolvedValue([]); mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockAllReqs.mockResolvedValue([
      { kind: 'tool', id: 'a1', title: 'CRM read', from: 'om-b', context: 'agent domain sales', status: 'approved', stage: 'build', requestedAt: hoursAgo(30), changedAt: hoursAgo(2) },
      { kind: 'change', id: 'a2', title: 'Empty list', from: 'om-c', context: 'agent domain sales', status: 'declined', stage: 'closed', requestedAt: hoursAgo(9), changedAt: hoursAgo(1) }]);
    mockLast.mockResolvedValue(new Map([['a1', { by: 'requester', at: hoursAgo(0) }]]));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(mockLast).toHaveBeenCalledWith(new Map([['a1', 'om-b'], ['a2', 'om-c']]));
    expect(mockNamesFor).toHaveBeenCalledTimes(1);
    expect(r.body.all).toEqual([
      { kind: 'tool', id: 'a1', title: 'CRM read', from: 'om-b', fromName: 'Bea Builder', context: 'agent domain sales', status: 'approved', stage: 'build',
        requestedAt: hoursAgo(30), changedAt: hoursAgo(2), lastMessage: { by: 'requester', at: hoursAgo(0) } },
      { kind: 'change', id: 'a2', title: 'Empty list', from: 'om-c', context: 'agent domain sales', status: 'declined', stage: 'closed',
        requestedAt: hoursAgo(9), changedAt: hoursAgo(1), lastMessage: null }]);
  });
  it('a failed all-requests read costs only that list: the queue still shows, logged as board_queue_all_requests_failed', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'change', title: 'Rename', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockAllReqs.mockRejectedValue(new Error('db down'));
    const r = await request(app).get('/api/board/queue').set(as(KES));
    expect(r.status).toBe(200); expect(r.body.items).toHaveLength(1); expect(r.body.all).toEqual([]);
    expect(warnSpy.mock.calls.map((c) => String(c[0])).join()).toContain('board_queue_all_requests_failed');
  });
  describe('build ticket (the Enterprise build handoff, from an approved tool card)', () => {
    const url = (id = RID) => `/api/board/queue/tool/${id}/build-ticket`;
    const ticket = (u: string | null, error: string | null = null) => ({ handoff: { ticket: { url: u, error } } });
    it('opens it with the tool name from the request\'s own detail row and the same deps the admin page uses', async () => {
      mockDetail.mockResolvedValue({ tool_name: 'crm_read' });
      mockHandoff.mockResolvedValue({ kind: 'opened', ...ticket('https://bc/t/1') });
      const r = await request(app).post(url()).set(as(ALI));
      expect(r.status).toBe(201); expect(r.body).toEqual({ url: 'https://bc/t/1', already_open: false });
      expect(mockHandoff).toHaveBeenCalledWith({ requestId: RID, toolName: 'crm_read' }, { r: 1, t: 1 });
    });
    it('a second click returns the ticket already opened (the service looks first), never a second one', async () => {
      mockDetail.mockResolvedValue({ tool_name: 'crm_read' });
      mockHandoff.mockResolvedValue({ kind: 'exists', ...ticket('https://bc/t/1') });
      const r = await request(app).post(url()).set(as(KES));
      expect(r.status).toBe(200); expect(r.body).toEqual({ url: 'https://bc/t/1', already_open: true });
    });
    it('not approved to build: 409 with the reason; Basecamp refused: 502; unknown request or bad id: 404', async () => {
      mockDetail.mockResolvedValue({ tool_name: 'crm_read' });
      mockHandoff.mockResolvedValueOnce({ kind: 'not_approved', status: 'submitted' });
      const r1 = await request(app).post(url()).set(as(ALI));
      expect(r1.status).toBe(409); expect(r1.body.error).toMatch(/is submitted/);
      mockHandoff.mockResolvedValueOnce({ kind: 'opened', ...ticket(null, 'Basecamp 503') });
      const r2 = await request(app).post(url()).set(as(ALI));
      expect(r2.status).toBe(502); expect(r2.body.error).toMatch(/Basecamp 503/);
      mockDetail.mockResolvedValue(null);
      expect((await request(app).post(url()).set(as(ALI))).status).toBe(404);
      expect((await request(app).post(url('not-a-uuid')).set(as(ALI))).status).toBe(404);
    });
    it('a builder or an owner who is not on the approver list gets 403 and nothing is opened', async () => {
      for (const who of [BUILDER, OWNER_NOT_APPROVER]) expect((await request(app).post(url()).set(as(who))).status).toBe(403);
      expect(mockHandoff).not.toHaveBeenCalled();
    });
    it('a handoff that throws is a logged 500, never an unhandled crash', async () => {
      mockDetail.mockResolvedValue({ tool_name: 'crm_read' }); mockHandoff.mockRejectedValue(new Error('db down'));
      const r = await request(app).post(url()).set(as(ALI));
      expect(r.status).toBe(500); expect(errSpy).toHaveBeenCalled();
    });
  });
  it('a failed reply read costs only the signal: the queue still shows, logged as board_queue_replies_failed', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'change', title: 'Rename', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockReplies.mockRejectedValue(new Error('db down'));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200); expect(r.body.items).toHaveLength(1); expect(r.body.replies).toEqual([]);
    expect(r.body.items[0].lastMessage).toBeNull();
    expect(warnSpy.mock.calls.map((c) => String(c[0])).join()).toContain('board_queue_replies_failed');
  });
  it('a gov project whose needs fail to load is logged and skipped; the rest of the queue still shows', async () => {
    mockAll.mockResolvedValue([]); mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ title: 'H', deliveryProjectId: P1, updatedAt: null }] });
    mockNeeds.mockRejectedValue(new Error('x'));
    const r = await request(app).get('/api/board/queue').set(as(KES));
    expect(r.status).toBe(200); expect(r.body.items).toEqual([]); expect(warnSpy).toHaveBeenCalled();
  });
  it('a builder or an owner who is not on the approver list gets 403 and nothing is read', async () => {
    for (const who of [BUILDER, OWNER_NOT_APPROVER]) expect((await request(app).get('/api/board/queue').set(as(who))).status).toBe(403);
    expect(mockAll).not.toHaveBeenCalled(); expect(mockNamesFor).not.toHaveBeenCalled();
  });
});

describe('decide: the SAME admin decide controllers, as the approver, only for approvers', () => {
  it('Ali and Kes reach handleDecideToolRequest / handleDecideChangeRequest with admin = { email } only', async () => {
    expect((await request(app).post(`/api/board/queue/tool/${RID}/decide`).set(as(ALI)).send({ verb: 'deny' })).body).toEqual({ handled: 'decide_tool' });
    expect((await request(app).post(`/api/board/queue/change/${RID}/decide`).set(as(KES)).send({ decision: 'approved' })).body).toEqual({ handled: 'decide_change' });
    expect(seen.map((s) => s.admin)).toEqual([{ email: 'ali@colaberry.com' }, { email: 'kes@colaberry.com' }]);
    expect(seen[0].params).toEqual({ id: RID });
  });
  it('a non-approver cannot decide either kind, even holding admin sections (403 before the controller)', async () => {
    for (const who of [BUILDER, OWNER_NOT_APPROVER]) {
      expect((await request(app).post(`/api/board/queue/tool/${RID}/decide`).set(as(who)).send({ verb: 'approve_to_build' })).status).toBe(403);
      expect((await request(app).post(`/api/board/queue/change/${RID}/decide`).set(as(who)).send({})).status).toBe(403);
    }
    expect(seen).toHaveLength(0);
  });
});
