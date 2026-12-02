jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockFindRequest = jest.fn(), mockRecorded = jest.fn(), mockDecisions = jest.fn();
const mockToolSummary = jest.fn();
const mockMessages = jest.fn(), mockBuild = jest.fn(), mockNeeds = jest.fn(), mockNamesFor = jest.fn(), accessCalls: unknown[] = [];
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardPeople', () => ({ requesterNames: async (ids: string[]) => { mockNamesFor(ids); return (id: string) => ({ 'om-b': 'Bea Builder' } as Record<string, string>)[id]; } }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/agentDomain/recordedHumans', () => ({ resolveRecordedHumans: (...a: unknown[]) => mockRecorded(...a) }));
jest.mock('../../models/AgentDomainChangeRequest', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockFindRequest(...a) } }));
jest.mock('../../services/agentDomain/toolRequestDecisionService', () => ({ loadDecisions: (...a: unknown[]) => mockDecisions(...a) }));
jest.mock('../../services/agentDomain/toolRequestBuildProgressService', () => ({ listBuildEvents: (...a: unknown[]) => mockBuild(...a) }));
jest.mock('../../services/board/boardReplies', () => ({
  ...jest.requireActual('../../services/board/boardReplies'), loadToolSummary: (...a: unknown[]) => mockToolSummary(...a) }));
jest.mock('../../services/agentDomain/toolRequestConversationService', () => ({
  ...jest.requireActual('../../services/agentDomain/toolRequestConversationService'), listMessages: (...a: unknown[]) => mockMessages(...a) }));
jest.mock('../../middlewares/govProjectAccess', () => ({ requireGovProjectAccess: () => (req: any, _res: any, next: any) => { accessCalls.push(req.admin); next(); } }));
jest.mock('../../services/factory/proposal/collectProjectNeeds', () => ({ collectProjectNeeds: (...a: unknown[]) => mockNeeds(...a) }));
const mockGetTicket = jest.fn();
jest.mock('../../services/board/ticketStore', () => ({ getTicket: (...a: unknown[]) => mockGetTicket(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { changeSentence, requesterAnsweredLast, trackAgentRequest, turnFor } from '../../services/board/boardTrack';

/** TB1.5 View request: where a request is and whose turn, derived from existing rows (CC-20261130-u0st). */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const base = { name: 'x', known: true, sections: [], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const RID = '77777777-7777-4777-8777-777777777777', P1 = '88888888-8888-4888-8888-888888888888';
const BUILDER = { ...base, email: 'builder@x.com', isApprover: false, agentDomains: ['admissions'] };
const INTERN = { ...base, email: 'gov@x.com', isApprover: false, govMember: true, govProjects: [P1] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const ROW = { id: RID, kind: 'tool', title: 'CRM read tool', domain_key: 'admissions', status: 'submitted', requested_by_identity: 'om-b',
  requested_at: new Date('2026-11-28T15:00:00.000Z'), declined_reason: null };
const dec = (verb: string, o: object = {}) => ({ verb, reason: null, missing_field: null, assigned_tool_name: null, decided_at: '2026-11-29T00:00:00.000Z', decided_by_identity: 'ali', ...o });

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); accessCalls.length = 0; setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockRecorded.mockResolvedValue(['om-b']); mockDecisions.mockResolvedValue([]); mockMessages.mockResolvedValue([]); mockBuild.mockResolvedValue([]);
  mockGetTicket.mockResolvedValue(null);
});
afterEach(() => errSpy.mockRestore());

describe('turnFor / changeSentence (pure)', () => {
  it('who holds the ball at each state', () => {
    expect(turnFor('submitted', [])).toBe('approver');
    expect(turnFor('submitted', [dec('send_back', { missing_field: 'purpose' })])).toBe('requester');
    expect(turnFor('approved', [dec('approve_to_build')])).toBe('platform');
    expect(turnFor('approved', [dec('approve_to_build')], [{ event: 'handed_over', occurred_at: 'x', note: null }])).toBe('nobody');
    expect(turnFor('approved', [dec('assign_existing_tool', { assigned_tool_name: 'Gmail' })])).toBe('nobody');
    for (const s of ['declined', 'withdrawn']) expect(turnFor(s, [])).toBe('nobody');
  });
  it('sent back, then the requester answers or resubmits -> the approver turn again (2026-12-02)', () => {
    const sent = [dec('send_back', { missing_field: 'purpose' })];
    expect(turnFor('submitted', sent, [], true)).toBe('approver');
    expect(turnFor('submitted', sent, [], false)).toBe('requester');
    // The requester's message is the last one and newer than the decision -> answered.
    expect(requesterAnsweredLast(sent, { by: 'requester', at: '2026-11-29T01:00:00.000Z' })).toBe(true);
    // Written before the decision, or the team wrote last (sent back, answered, Ali replied again) -> not answered.
    expect(requesterAnsweredLast(sent, { by: 'requester', at: '2026-11-28T23:00:00.000Z' })).toBe(false);
    expect(requesterAnsweredLast(sent, { by: 'team', at: '2026-11-29T02:00:00.000Z' })).toBe(false);
    expect(requesterAnsweredLast([], { by: 'requester', at: '2026-11-29T01:00:00.000Z' })).toBe(false);
    expect(requesterAnsweredLast(sent, null)).toBe(false);
  });
  it('the team writing last on a submitted request makes it the requester turn, as on the board (change-request send-back)', () => {
    expect(turnFor('submitted', [], [], false, true)).toBe('requester');
    expect(turnFor('submitted', [], [], false, false)).toBe('approver');
    expect(turnFor('approved', [dec('approve_to_build')], [], false, true)).toBe('platform');
  });
  it('change requests read in words from their status', () => {
    expect(changeSentence('declined', 'Out of scope')).toBe('Declined: Out of scope');
    expect(changeSentence('submitted', null)).toMatch(/Waiting for a decision/);
  });
});

describe('GET /api/board/track/agent/:id', () => {
  it('the requester sees the timeline, the platform sentence and whose turn (sent back -> theirs)', async () => {
    mockFindRequest.mockResolvedValue({ ...ROW, get: () => ROW });
    mockDecisions.mockResolvedValue([dec('send_back', { missing_field: 'purpose' })]);
    mockMessages.mockResolvedValue([{ id: 'm1', author_identity: 'ali', posted_at: '2026-11-29T01:00:00.000Z', body: 'What is it for?' }]);
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'tool', id: RID, requestedBy: 'Bea Builder', turn: 'requester', requestedAt: '2026-11-28T15:00:00.000Z',
      whereItStands: 'Sent back for more detail on "purpose". Waiting on the requester.',
      messages: [{ author: 'ali', body: 'What is it for?', at: '2026-11-29T01:00:00.000Z' }] });
  });
  it('a sent-back request the requester answered is the approver turn again on the tracker', async () => {
    mockFindRequest.mockResolvedValue({ ...ROW, get: () => ROW });
    mockDecisions.mockResolvedValue([dec('send_back', { missing_field: 'purpose' })]);
    mockMessages.mockResolvedValue([{ id: 'm1', author_identity: 'om-b', posted_at: '2026-11-29T02:00:00.000Z', body: 'Updated and resubmitted' }]);
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER));
    expect(r.status).toBe(200); expect(r.body.turn).toBe('approver');
  });
  it('the intern list path (no thread loaded, batched lastMessage) uses the same rule: answered after the send-back -> approver', async () => {
    mockDecisions.mockResolvedValue([dec('send_back', { missing_field: 'purpose' })]);
    const row = { id: RID, kind: 'tool', title: 'x', domain_key: 'admissions', status: 'submitted', requested_at: null, declined_reason: null, requested_by_identity: 'om-b' };
    const answered = await trackAgentRequest(row, { withMessages: false, lastMessage: { by: 'requester', at: '2026-11-29T02:00:00.000Z' } });
    expect(answered.turn).toBe('approver'); expect(mockMessages).not.toHaveBeenCalled();
    const teamAgain = await trackAgentRequest(row, { withMessages: false, lastMessage: { by: 'team', at: '2026-11-29T03:00:00.000Z' } });
    expect(teamAgain.turn).toBe('requester');
  });
  it('sent back, the intern answered, then the team replied again: the requester turn again (agrees with the board)', async () => {
    mockFindRequest.mockResolvedValue({ ...ROW, get: () => ROW });
    mockDecisions.mockResolvedValue([dec('send_back', { missing_field: 'purpose' })]);
    mockMessages.mockResolvedValue([
      { id: 'm1', author_identity: 'om-b', posted_at: '2026-11-29T02:00:00.000Z', body: 'Updated and resubmitted' },
      { id: 'm2', author_identity: 'ali@colaberry.com', posted_at: '2026-11-29T03:00:00.000Z', body: 'Still missing the threshold' }]);
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER));
    expect(r.status).toBe(200); expect(r.body.turn).toBe('requester');
  });
  it('carries the ask itself (description, tool answers) and who wrote last, so the board can show the request', async () => {
    const SUMMARY = { toolName: 'crm_read', purpose: 'Read the CRM', taskUnblocked: 'L3', manualToday: 'By hand', actsOnOutput: 'Rep',
      judgedThreshold: '90%', triedInProduct: 'used_by_hand', missingFromProduct: 'No API', neededBy: '2026-12-10' };
    mockToolSummary.mockResolvedValue(SUMMARY);
    const row = { ...ROW, description: 'I need the CRM read' };
    mockFindRequest.mockResolvedValue({ ...row, get: () => row });
    mockDecisions.mockResolvedValue([]);
    mockMessages.mockResolvedValue([
      { id: 'm1', author_identity: 'ali@colaberry.com', posted_at: '2026-11-29T01:00:00.000Z', body: 'Pick one of these' },
      { id: 'm2', author_identity: 'OM-B', posted_at: '2026-11-29T03:00:00.000Z', body: 'Number 2' }]);
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ description: 'I need the CRM read', toolRequest: SUMMARY,
      // The requester's own reply, matched case-insensitively, and it leaves the decision-based turn alone.
      lastMessage: { by: 'requester', at: '2026-11-29T03:00:00.000Z' }, turn: 'approver' });
  });
  it('a change request with no thread and no description says so plainly (nulls, never a guess)', async () => {
    mockToolSummary.mockResolvedValue(null);
    const row = { ...ROW, kind: 'change', description: null };
    mockFindRequest.mockResolvedValue({ ...row, get: () => row });
    mockDecisions.mockResolvedValue([]); mockMessages.mockResolvedValue([]);
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(ALI));
    expect(r.body).toMatchObject({ kind: 'change', description: null, toolRequest: null, lastMessage: null, ticketUrl: null });
    expect(mockToolSummary).not.toHaveBeenCalled();
  });
  it('carries the request Basecamp ticket once opened; a failed ticket read costs only the link (logged)', async () => {
    mockFindRequest.mockResolvedValue({ ...ROW, get: () => ROW });
    mockGetTicket.mockResolvedValueOnce({ url: 'https://bc/t/9' });
    const r = await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER));
    expect(r.status).toBe(200); expect(r.body.ticketUrl).toBe('https://bc/t/9');
    expect(mockGetTicket).toHaveBeenCalledWith('request', RID);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockGetTicket.mockRejectedValueOnce(new Error('db down'));
    const r2 = await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER));
    expect(r2.status).toBe(200); expect(r2.body.ticketUrl).toBeNull();
    expect(warn.mock.calls.map((c) => String(c[0])).join()).toContain('board_track_ticket_failed');
    warn.mockRestore();
  });
  it('someone else\'s request is 404 like a missing one; an approver sees any', async () => {
    mockFindRequest.mockResolvedValue({ ...ROW, get: () => ROW }); mockRecorded.mockResolvedValue(['om-other']);
    expect((await request(app).get(`/api/board/track/agent/${RID}`).set(as(BUILDER))).status).toBe(404);
    expect(mockNamesFor).not.toHaveBeenCalled(); // no name lookup for someone who may not see the request
    expect((await request(app).get(`/api/board/track/agent/${RID}`).set(as(ALI))).body.turn).toBe('approver');
  });
});

describe('GET /api/board/track/gov/:projectId/:key', () => {
  const need = (key: string, o: object = {}) => ({ kind: 'fact', key, ask: `Answer ${key}`, why: 'needed', usedIn: [], format: 'text', blocking: 'score', ...o });
  it('an open fact is the team\'s turn; an open approval is the approver\'s', async () => {
    mockNeeds.mockResolvedValue([need('fact:staff'), need('gold:go', { kind: 'approval' })]);
    expect((await request(app).get(`/api/board/track/gov/${P1}/fact:staff`).set(as(INTERN))).body).toMatchObject({ status: 'open', turn: 'requester' });
    expect((await request(app).get(`/api/board/track/gov/${P1}/gold:go`).set(as(ALI))).body).toMatchObject({ status: 'open', turn: 'approver' });
    expect(accessCalls).toEqual([{ email: 'gov@x.com' }]);
  });
  it('a need hidden from an intern is never described (reads as not open), and a non-member project is 404', async () => {
    mockNeeds.mockResolvedValue([need('fact:pricing:rate', { ask: 'Hourly rate $' })]);
    const r = await request(app).get(`/api/board/track/gov/${P1}/fact:pricing:rate`).set(as(INTERN));
    expect(r.body).toMatchObject({ status: 'answered', turn: 'nobody' }); expect(JSON.stringify(r.body)).not.toContain('Hourly');
    expect((await request(app).get('/api/board/track/gov/99999999-9999-4999-8999-999999999999/x').set(as(INTERN))).status).toBe(404);
  });
});
