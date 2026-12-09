jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockTicket = jest.fn();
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
jest.mock('../../services/board/requestTicket', () => ({ ensureRequestTicket: (...a: unknown[]) => mockTicket(...a) }));
const mockTicketUrls = jest.fn();
const mockVetted = jest.fn(), mockVettedBrief = jest.fn();
jest.mock('../../services/board/boardVettedBids', () => ({ vettedBids: (...a: unknown[]) => mockVetted(...a) }));
jest.mock('../../services/board/boardDecisionBrief', () => ({ loadVettedBrief: (...a: unknown[]) => mockVettedBrief(...a) }));
const mockPass = jest.fn(), mockBriefPost = jest.fn();
jest.mock('../../services/board/boardBriefTicket', () => ({ postBrief: (...a: unknown[]) => mockBriefPost(...a) }));
jest.mock('../../services/board/boardVettedPass', () => ({ passVettedBid: (...a: unknown[]) => mockPass(...a) }));
const mockDecided = jest.fn(async () => new Map());
jest.mock('../../services/board/boardGovDecision', () => ({ ...jest.requireActual('../../services/board/boardGovDecision'), decidedSet: (...a: unknown[]) => (mockDecided as any)(...a) }));
const mockSaveRubric = jest.fn();
jest.mock('../../services/board/bidRubric', () => ({ ...jest.requireActual('../../services/board/bidRubric'), saveRubric: (...a: unknown[]) => mockSaveRubric(...a) }));
const mockAssigned = jest.fn(async () => [] as string[]);
jest.mock('../../services/board/govAssigned', () => ({ ...jest.requireActual('../../services/board/govAssigned'), assignedGovProjects: (...a: unknown[]) => (mockAssigned as any)(...a) })); // GP1
jest.mock('../../services/board/govNeedCounts', () => ({ ...jest.requireActual('../../services/board/govNeedCounts'), sqlNeedRows: async () => ({ gaps: [], versions: [], resolved: [] }) })); // GP1b
jest.mock('../../services/board/govRetired', () => ({ ...jest.requireActual('../../services/board/govRetired'), sqlRetiredIds: async () => [] })); // GP5
jest.mock('../../services/board/ticketStore', () => ({ ticketUrls: (...a: unknown[]) => mockTicketUrls(...a) }));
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
const RAM = { ...base, email: 'ram@colaberry.com', isApprover: false, govTeam: true, sections: ['gov_contracts'] };
const BUILDER = { ...base, email: 'builder@x.com', isApprover: false, agentDomains: ['admissions'] };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const RID = '55555555-5555-4555-8555-555555555555', P1 = '66666666-6666-4666-8666-666666666666';
const NOW = Date.parse('2026-11-30T18:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

let errSpy: jest.SpyInstance, warnSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); seen.length = 0; setBoardReady(true);
  mockReplies.mockResolvedValue([]); mockLast.mockResolvedValue(new Map()); mockAllReqs.mockResolvedValue([]); mockTicketUrls.mockResolvedValue(new Map()); mockVetted.mockResolvedValue([]);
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
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ key: 'gws:18c1b2dc-a26d-4011-9734-0ad39c075166', title: 'Herriman', agency: 'City', stage: 'in_build', closeDate: '2026-12-05', daysLeft: 3, interns: [{ name: 'Om' }], deliveryProjectId: P1, updatedAt: null }] });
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
    // Each live contract is its own card, priority at 5 days or fewer, with its stored list link read in one batch.
    expect(r.body.gov).toEqual([{ projectId: P1, title: 'Herriman', agency: 'City', stage: 'in_build', closeDate: '2026-12-05', daysLeft: 3,
      priority: true, interns: ['Om'], ticketUrl: null, deciding: true, bidId: '18c1b2dc-a26d-4011-9734-0ad39c075166', assignedToMe: false, openNeeds: 0, blockingNeeds: 0 }]);
    expect(mockTicketUrls).toHaveBeenCalledWith('gov', [P1]);
    // 2026-12-03: once Ali or Kes decides to bid it is no longer deciding; if the decision read fails, the platform stage shows (in_build = not deciding).
    mockDecided.mockResolvedValueOnce(new Map([[P1, { by: 'ali@colaberry.com', at: 'x' }]]) as any);
    expect((await request(app).get('/api/board/queue').set(as(ALI))).body.gov[0].deciding).toBe(false);
    mockDecided.mockResolvedValueOnce(null as any);
    expect((await request(app).get('/api/board/queue').set(as(ALI))).body.gov[0].deciding).toBe(false);
  });
  it('gov cards: only contracts with an intern; vetted bids from the morning report come as their own list', async () => {
    mockAll.mockResolvedValue([]); mockNeeds.mockResolvedValue([]);
    const P2 = '77777777-7777-4777-8777-777777777777';
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [
      { title: 'Staffed', agency: 'City', stage: 'in_build', closeDate: null, daysLeft: 20, interns: [{ name: 'Om' }], deliveryProjectId: P1, updatedAt: null },
      { title: 'Nobody yet', agency: 'County', stage: 'ready_to_assign', closeDate: null, daysLeft: 20, interns: [], deliveryProjectId: P2, updatedAt: null }] });
    const bid = { id: 'abc-123', title: 'Dallas LMS', agency: 'City of Dallas', closeDate: '2026-12-10', daysLeft: 8, priority: false, fitScore: 80,
      estimatedValue: null, valueBasis: null, category: null, coveragePct: 100, reason: 'Matches our services', quote: null,
      openUrl: 'https://enterprise.colaberry.ai/admin/gov-qualification?gws=gws%3Aabc-123', sourceUrl: null };
    mockVetted.mockResolvedValue([bid]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => g.title)).toEqual(['Staffed']);
    expect(r.body.vetted).toEqual([bid]);
  });
  it('GET /api/board/vetted/:id/brief: approvers get the decision brief; 404 when not vetted; bad id 404 with no read; 403 for others', async () => {
    mockVettedBrief.mockResolvedValue(null);
    expect((await request(app).get('/api/board/vetted/abc-123/brief').set(as(ALI))).status).toBe(404);
    mockVettedBrief.mockClear();
    expect((await request(app).get('/api/board/vetted/a%20b/brief').set(as(ALI))).status).toBe(404);
    expect(mockVettedBrief).not.toHaveBeenCalled();
    expect((await request(app).get('/api/board/vetted/abc-123/brief').set(as(BUILDER))).status).toBe(403);
    expect(mockVettedBrief).not.toHaveBeenCalled();
    const decision = { verdict: 'pursue', bidScore: { score: 82, band: 'go', bandLabel: 'Go for it', confidence: 100, parts: [] }, headline: 'AI recommends bidding.',
      reason: null, quote: null, coveragePct: 100, fitScore: 80, estimatedValue: null, valueNote: 'no value published', category: null, whatTheyWant: 'An LMS',
      whatWedBuild: 'An LMS', counts: { have: 3, partial: 1, new: 0 }, capabilities: [], risks: [], questions: [], requirementsCount: 200, hasVetting: true,
      nextSteps: [], openUrl: null, sourceUrl: null };
    mockVettedBrief.mockResolvedValue({ id: 'abc-123', title: 'Dallas LMS', agency: null, closeDate: null, daysLeft: null, priority: false, fitScore: 80,
      estimatedValue: null, valueBasis: null, category: null, coveragePct: 100, reason: null, quote: null, openUrl: 'https://x', sourceUrl: null, decision, rubric: null });
    const r = await request(app).get('/api/board/vetted/abc-123/brief').set(as(KES));
    expect(r.status).toBe(200);
    expect(r.body.decision.bidScore.score).toBe(82);
    expect(r.body.rubric).toBeNull();
    // 2026-12-03: with the rubric its tab wrote, the Brief carries it whole.
    const rubric = { ...require('../../services/board/bidRubric').BidRubricIn.parse(require('../../services/board/__tests__/fixtures/debtbookRubric.json')), writtenBy: 'ali@colaberry.com', writtenAt: '2026-12-03T12:00:00.000Z' };
    mockVettedBrief.mockResolvedValue({ id: 'abc-123', title: 'Dallas LMS', agency: null, closeDate: null, daysLeft: null, priority: false, fitScore: 80,
      estimatedValue: null, valueBasis: null, category: null, coveragePct: 100, reason: null, quote: null, openUrl: 'https://x', sourceUrl: null, decision, rubric });
    const r2 = await request(app).get('/api/board/vetted/abc-123/brief').set(as(KES));
    expect(r2.status).toBe(200);
    expect(r2.body.rubric).toMatchObject({ call: 'pass', callLabel: 'Do not bid', writtenBy: 'ali@colaberry.com' });
    expect(r2.body.rubric.gates[1].rows[1].tone).toBe('unknown');
    expect(mockVettedBrief).toHaveBeenCalledWith('abc-123');
  });
  it('the gov team (Ram): the gov half only (contracts with an intern + vetted bids), never intern requests or gov needs; vetted Briefs open', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ title: 'Staffed', agency: null, stage: 'in_build', closeDate: null, daysLeft: 20, interns: [{ name: 'Om' }], deliveryProjectId: P1, updatedAt: null }] });
    mockVetted.mockResolvedValue([]);
    const r = await request(app).get('/api/board/queue').set(as(RAM));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ items: [], all: [], replies: [], staleCount: 0 });
    expect(r.body.gov.map((g: any) => g.title)).toEqual(['Staffed']);
    expect(mockAll).not.toHaveBeenCalled(); expect(mockNeeds).not.toHaveBeenCalled();
    mockVettedBrief.mockResolvedValue(null);
    expect((await request(app).get('/api/board/vetted/abc/brief').set(as(RAM))).status).toBe(404); // reached the loader
    expect(mockVettedBrief).toHaveBeenCalledWith('abc');
    // ...but deciding an intern request stays with the approvers.
    expect((await request(app).post(`/api/board/queue/tool/${RID}/decide`).set(as(RAM)).send({})).status).toBe(403);
  });
  it('POST /api/board/vetted/:id/pass: the gov team passes (who + reason recorded); 404 gone; 400 bad body; 503; 500; 403 others; 401 signed out', async () => {
    mockPass.mockResolvedValue('passed');
    const ok = await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({ reason: 'Not our space' });
    expect(ok.status).toBe(200); expect(ok.body).toEqual({ passed: true });
    expect(mockPass).toHaveBeenCalledWith('abc-123', 'ali@colaberry.com', 'Not our space');
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(RAM)).send({})).status).toBe(200);
    expect(mockPass).toHaveBeenLastCalledWith('abc-123', 'ram@colaberry.com', null);
    mockPass.mockResolvedValue('not_found');
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({})).status).toBe(404);
    mockPass.mockResolvedValue('unconfigured');
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({})).status).toBe(503);
    mockPass.mockRejectedValue(new Error('db down'));
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({})).status).toBe(500);
    mockPass.mockClear();
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({ reason: 'x'.repeat(501) })).status).toBe(400);
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(ALI)).send({ reason: 'ok', extra: 1 })).status).toBe(400);
    expect((await request(app).post('/api/board/vetted/a%20b/pass').set(as(ALI)).send({})).status).toBe(404);
    expect((await request(app).post('/api/board/vetted/abc-123/pass').set(as(BUILDER)).send({})).status).toBe(403);
    expect((await request(app).post('/api/board/vetted/abc-123/pass').send({})).status).toBe(401);
    expect(mockPass).not.toHaveBeenCalled();
  });
  it('POST /api/board/vetted/:id/rubric: the gov team saves a valid rubric for a vetted bid; 400 names the problems; 404; 500; 403 others; 401 signed out', async () => {
    const rubric = require('../../services/board/__tests__/fixtures/debtbookRubric.json');
    mockVetted.mockResolvedValue([{ id: 'abc-123' }]);
    mockSaveRubric.mockResolvedValue('2026-12-03T12:00:00.000Z');
    const ok = await request(app).post('/api/board/vetted/abc-123/rubric').set(as(ALI)).send(rubric);
    expect(ok.status).toBe(200); expect(ok.body).toEqual({ saved: true, writtenAt: '2026-12-03T12:00:00.000Z' });
    expect(mockSaveRubric).toHaveBeenCalledWith('abc-123', expect.objectContaining({ call: 'pass', headline: expect.stringMatching(/^TxDOT/) }), 'ali@colaberry.com');
    expect((await request(app).post('/api/board/vetted/abc-123/rubric').set(as(RAM)).send(rubric)).status).toBe(200);
    expect(mockSaveRubric).toHaveBeenLastCalledWith('abc-123', expect.anything(), 'ram@colaberry.com');
    mockSaveRubric.mockClear();
    const bad = await request(app).post('/api/board/vetted/abc-123/rubric').set(as(ALI)).send({ ...rubric, call: 'maybe', price: 5 });
    expect(bad.status).toBe(400); expect(bad.body.problems.join(' ')).toMatch(/call/);
    expect((await request(app).post('/api/board/vetted/gone/rubric').set(as(ALI)).send(rubric)).status).toBe(404); // not on the vetted list
    expect((await request(app).post('/api/board/vetted/a%20b/rubric').set(as(ALI)).send(rubric)).status).toBe(404);
    expect((await request(app).post('/api/board/vetted/abc-123/rubric').set(as(BUILDER)).send(rubric)).status).toBe(403);
    expect((await request(app).post('/api/board/vetted/abc-123/rubric').send(rubric)).status).toBe(401);
    expect(mockSaveRubric).not.toHaveBeenCalled();
    mockSaveRubric.mockRejectedValue(new Error('db down'));
    expect((await request(app).post('/api/board/vetted/abc-123/rubric').set(as(ALI)).send(rubric)).status).toBe(500);
    // Same rubric twice: two upserts of the same bid, same end state (the store replaces, never duplicates).
    mockSaveRubric.mockResolvedValue('2026-12-03T12:00:00.000Z'); mockSaveRubric.mockClear();
    await request(app).post('/api/board/vetted/abc-123/rubric').set(as(ALI)).send(rubric);
    await request(app).post('/api/board/vetted/abc-123/rubric').set(as(ALI)).send(rubric);
    expect(mockSaveRubric.mock.calls[0]).toEqual(mockSaveRubric.mock.calls[1]);
  });
  it('Post Brief: approvers on intern requests, the gov team on contracts; 201 posted, 200 just posted, 409 no ticket, 404, 500; others 403', async () => {
    mockBriefPost.mockResolvedValue('posted');
    const r1 = await request(app).post(`/api/board/queue/change/${RID}/brief-post`).set(as(KES)).send({});
    expect(r1.status).toBe(201); expect(r1.body).toEqual({ posted: true });
    expect(mockBriefPost).toHaveBeenLastCalledWith('request', RID, 'manual', 'kes@colaberry.com', undefined);
    expect((await request(app).post(`/api/board/queue/tool/${RID}/brief-post`).set(as(ALI)).send({})).status).toBe(201);
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(RAM)).send({})).status).toBe(201);
    expect(mockBriefPost).toHaveBeenLastCalledWith('gov', P1, 'manual', 'ram@colaberry.com', undefined);
    // GP5: a gov contract posts the server's Package Brief; a page the client sends is still validated but never forwarded.
    const PAGE = '<!doctype html><html><body>brief</body></html>';
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({ html: PAGE, reason: 'initial' })).status).toBe(201);
    expect(mockBriefPost).toHaveBeenLastCalledWith('gov', P1, 'initial', 'ali@colaberry.com', undefined);
    // An intern request still posts the board's own page.
    expect((await request(app).post(`/api/board/queue/tool/${RID}/brief-post`).set(as(ALI)).send({ html: PAGE })).status).toBe(201);
    expect(mockBriefPost).toHaveBeenLastCalledWith('request', RID, 'manual', 'ali@colaberry.com', PAGE);
    const n = mockBriefPost.mock.calls.length;
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({ html: '<script>x</script>' })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({ html: PAGE, reason: 'later' })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({ html: PAGE, extra: 1 })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({ html: '<!doctype html>' + 'x'.repeat(3_000_001) })).status).toBeGreaterThanOrEqual(400); // 413 here (test app limit), 400 in prod (5 MB limit, 3 MB cap)
    expect(mockBriefPost.mock.calls.length).toBe(n);
    mockBriefPost.mockResolvedValue('already');
    const r2 = await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({});
    expect(r2.status).toBe(200); expect(r2.body).toEqual({ posted: false, reason: 'just_posted' });
    mockBriefPost.mockResolvedValue('no_ticket');
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({})).status).toBe(409);
    mockBriefPost.mockResolvedValue('not_found');
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({})).status).toBe(404);
    mockBriefPost.mockRejectedValue(new Error('bc down'));
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(ALI)).send({})).status).toBe(500);
    mockBriefPost.mockClear();
    expect((await request(app).post('/api/board/gov/not-a-uuid/brief-post').set(as(ALI)).send({})).status).toBe(404);
    expect((await request(app).post(`/api/board/queue/change/${RID}/brief-post`).set(as(RAM)).send({})).status).toBe(403); // requests stay with approvers
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).set(as(BUILDER)).send({})).status).toBe(403);
    expect((await request(app).post(`/api/board/gov/${P1}/brief-post`).send({})).status).toBe(401);
    expect(mockBriefPost).not.toHaveBeenCalled();
  });
  it('a failed gov link read costs only the links (logged); no contracts means no read at all', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockAll.mockResolvedValue([]); mockNeeds.mockResolvedValue([]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ title: 'Far off', agency: null, stage: 'qualifying', closeDate: null, daysLeft: null, interns: [{ name: 'Om' }], deliveryProjectId: P1, updatedAt: null }] });
    mockTicketUrls.mockImplementation(async (t: string) => { if (t === 'gov') throw new Error('db'); return new Map(); });
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov).toEqual([expect.objectContaining({ projectId: P1, priority: false, ticketUrl: null })]);
    expect(warn.mock.calls.map((c) => String(c[0])).join()).toContain('board_queue_gov_tickets_failed');
    warn.mockRestore(); mockTicketUrls.mockReset(); mockTicketUrls.mockResolvedValue(new Map());
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    expect((await request(app).get('/api/board/queue').set(as(ALI))).body.gov).toEqual([]);
    expect(mockTicketUrls).not.toHaveBeenCalledWith('gov', expect.anything());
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
        requestedAt: hoursAgo(30), changedAt: hoursAgo(2), lastMessage: { by: 'requester', at: hoursAgo(0) }, ticketUrl: null },
      { kind: 'change', id: 'a2', title: 'Empty list', from: 'om-c', context: 'agent domain sales', status: 'declined', stage: 'closed',
        requestedAt: hoursAgo(9), changedAt: hoursAgo(1), lastMessage: null, ticketUrl: null }]);
  });
  it('ticket links: each request with a stored ticket carries ticketUrl on its card and in the all list (one read)', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'tool', title: 'CRM', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockAllReqs.mockResolvedValue([{ kind: 'tool', id: RID, title: 'CRM', from: 'om-b', context: 'c', status: 'submitted', stage: 'you', requestedAt: hoursAgo(1), changedAt: hoursAgo(1) },
      { kind: 'change', id: 'a2', title: 'X', from: 'om-c', context: 'c', status: 'approved', stage: 'build', requestedAt: hoursAgo(9), changedAt: hoursAgo(1) }]);
    mockTicketUrls.mockResolvedValue(new Map([[RID, 'https://bc/t/9']]));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(mockTicketUrls).toHaveBeenCalledTimes(1); expect(mockTicketUrls).toHaveBeenCalledWith('request', [RID, 'a2']);
    expect(r.body.items[0].ticketUrl).toBe('https://bc/t/9');
    expect(r.body.all.map((a: any) => a.ticketUrl)).toEqual(['https://bc/t/9', null]);
  });
  it('a failed ticket read costs only the links: the queue still shows, logged as board_queue_tickets_failed', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'tool', title: 'CRM', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockTicketUrls.mockRejectedValue(new Error('relation "board_tickets" does not exist'));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200); expect(r.body.items[0].ticketUrl).toBeNull();
    expect(warnSpy.mock.calls.map((c) => String(c[0])).join()).toContain('board_queue_tickets_failed');
  });
  it('a failed all-requests read costs only that list: the queue still shows, logged as board_queue_all_requests_failed', async () => {
    mockAll.mockResolvedValue([{ id: RID, kind: 'change', title: 'Rename', domain_key: 'sales', requested_by_identity: 'om-b', requested_at: hoursAgo(1) }]);
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] });
    mockAllReqs.mockRejectedValue(new Error('db down'));
    const r = await request(app).get('/api/board/queue').set(as(KES));
    expect(r.status).toBe(200); expect(r.body.items).toHaveLength(1); expect(r.body.all).toEqual([]);
    expect(warnSpy.mock.calls.map((c) => String(c[0])).join()).toContain('board_queue_all_requests_failed');
  });
  describe('request ticket (Intern Requests list, Tools / Change Requests groups)', () => {
    const url = (kind: string, id = RID, path = 'ticket') => `/api/board/queue/${kind}/${id}/${path}`;
    it('opens a tool or a change ticket as the approver who pressed it; 201 with the link, whether the intern follows, who is missing', async () => {
      mockTicket.mockResolvedValueOnce({ kind: 'opened', url: 'https://bc/t/1', follower: true, missing: ['kes@colaberry.com'] });
      const r1 = await request(app).post(url('tool')).set(as(ALI));
      expect(r1.status).toBe(201); expect(r1.body).toEqual({ url: 'https://bc/t/1', already_open: false, follower: true, missing: ['kes@colaberry.com'] });
      expect(mockTicket).toHaveBeenLastCalledWith('tool', RID, 'ali@colaberry.com');
      mockTicket.mockResolvedValueOnce({ kind: 'opened', url: 'https://bc/t/2', follower: false, missing: [] });
      const r2 = await request(app).post(url('change')).set(as(KES));
      expect(r2.status).toBe(201); expect(r2.body.follower).toBe(false);
      expect(mockTicket).toHaveBeenLastCalledWith('change', RID, 'kes@colaberry.com');
    });
    it('a second click returns the ticket already opened (200), never a second one', async () => {
      mockTicket.mockResolvedValue({ kind: 'exists', url: 'https://bc/t/1', follower: null, missing: [] });
      const r = await request(app).post(url('change')).set(as(ALI));
      expect(r.status).toBe(200); expect(r.body).toEqual({ url: 'https://bc/t/1', already_open: true, follower: null, missing: [] });
    });
    it('the older build-ticket path (Tab Board 1.37-1.38) is the same handler', async () => {
      mockTicket.mockResolvedValue({ kind: 'exists', url: 'https://bc/t/1', follower: null, missing: [] });
      for (const k of ['tool', 'change']) {
        const r = await request(app).post(url(k, RID, 'build-ticket')).set(as(KES));
        expect(r.status).toBe(200); expect(mockTicket).toHaveBeenLastCalledWith(k, RID, 'kes@colaberry.com');
      }
    });
    it('refusals map to 409 / 404 / 502 with the reason; a bad id is 404 before anything runs', async () => {
      for (const [kind, status] of [['wrong_kind', 409], ['not_found', 404], ['failed', 502]] as const) {
        mockTicket.mockResolvedValueOnce({ kind, message: 'because ' + kind });
        const r = await request(app).post(url('tool')).set(as(ALI));
        expect(r.status).toBe(status); expect(r.body.error).toBe('because ' + kind);
      }
      mockTicket.mockClear();
      expect((await request(app).post(url('change', 'not-a-uuid')).set(as(ALI))).status).toBe(404);
      expect(mockTicket).not.toHaveBeenCalled();
    });
    it('a builder or an owner who is not on the approver list gets 403 and nothing is opened', async () => {
      for (const who of [BUILDER, OWNER_NOT_APPROVER]) for (const k of ['tool', 'change']) for (const p of ['ticket', 'build-ticket']) expect((await request(app).post(url(k, RID, p)).set(as(who))).status).toBe(403);
      expect(mockTicket).not.toHaveBeenCalled();
    });
    it('a ticket flow that throws is a logged 500, never an unhandled crash', async () => {
      mockTicket.mockRejectedValue(new Error('basecamp down'));
      const r = await request(app).post(url('change')).set(as(ALI));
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
    mockAll.mockResolvedValue([]); mockGovLines.mockResolvedValue({ scope: 'all', contracts: [{ title: 'H', agency: null, stage: 'in_build', closeDate: null, daysLeft: null, interns: [], deliveryProjectId: P1, updatedAt: null }] });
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
