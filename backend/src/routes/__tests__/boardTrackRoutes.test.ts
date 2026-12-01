jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockFindRequest = jest.fn(), mockRecorded = jest.fn(), mockDecisions = jest.fn();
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
jest.mock('../../services/agentDomain/toolRequestConversationService', () => ({
  ...jest.requireActual('../../services/agentDomain/toolRequestConversationService'), listMessages: (...a: unknown[]) => mockMessages(...a) }));
jest.mock('../../middlewares/govProjectAccess', () => ({ requireGovProjectAccess: () => (req: any, _res: any, next: any) => { accessCalls.push(req.admin); next(); } }));
jest.mock('../../services/factory/proposal/collectProjectNeeds', () => ({ collectProjectNeeds: (...a: unknown[]) => mockNeeds(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { changeSentence, turnFor } from '../../services/board/boardTrack';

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
