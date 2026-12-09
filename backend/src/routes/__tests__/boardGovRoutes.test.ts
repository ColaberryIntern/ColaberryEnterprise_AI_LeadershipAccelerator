jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockGovLines = jest.fn(), mockNeeds = jest.fn(), mockResolve = jest.fn();
const mockResume = jest.fn(), mockTracks = jest.fn(), mockStories = jest.fn(), accessCalls: unknown[] = [];
const mockRetired = jest.fn(); // GP5
jest.mock('../../services/board/govRetired', () => ({ ...jest.requireActual('../../services/board/govRetired'), sqlRetiredIds: (...a: unknown[]) => mockRetired(...a) }));
let accessAllows = true;
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: (...a: unknown[]) => mockGovLines(...a) }));
// SW5.5: assignment (a working role) decides /gov/work; by default every member project is assigned, as before.
const mockAssigned = jest.fn(async (_e: string, ids: string[]) => ids);
jest.mock('../../services/board/govAssigned', () => ({ assignedGovProjects: (...a: [string, string[]]) => mockAssigned(...a) }));
jest.mock('../../middlewares/govProjectAccess', () => ({
  requireGovProjectAccess: () => (req: any, res: any, next: any) => {
    accessCalls.push({ admin: req.admin, projectId: req.params.projectId });
    if (accessAllows) next(); else res.status(404).json({ error: 'Not found' });
  },
}));
jest.mock('../../services/factory/proposal/collectProjectNeeds', () => ({ collectProjectNeeds: (...a: unknown[]) => mockNeeds(...a) }));
jest.mock('../../services/factory/proposal/resolveProjectNeed', () => ({ resolveProjectNeed: (...a: unknown[]) => mockResolve(...a) }));
jest.mock('../../services/factory/proposal/resumeCycles', () => ({ resumeUnblocked: (...a: unknown[]) => mockResume(...a) }));
jest.mock('../../models/ContractTrack', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockTracks(...a) } }));
const mockView = jest.fn(), mockGetTicket = jest.fn(), mockGovTicket = jest.fn();
jest.mock('../../services/board/govTicket', () => ({ ensureGovTicket: (...a: unknown[]) => mockGovTicket(...a) }));
jest.mock('../../services/factory/govProjectProjection', () => ({ getStudentGovProjectView: (...a: unknown[]) => mockView(...a) }));
const mockDecided = jest.fn(), mockSetDecision = jest.fn(), mockLoadRubric = jest.fn(), mockSaveRubric = jest.fn();
jest.mock('../../services/board/boardGovDecision', () => ({ ...jest.requireActual('../../services/board/boardGovDecision'),
  decidedSet: (...a: unknown[]) => mockDecided(...a), setGovDecision: (...a: unknown[]) => mockSetDecision(...a) }));
jest.mock('../../services/board/bidRubric', () => ({ ...jest.requireActual('../../services/board/bidRubric'),
  loadRubric: (...a: unknown[]) => mockLoadRubric(...a), saveRubric: (...a: unknown[]) => mockSaveRubric(...a) }));
const mockPass = jest.fn();
jest.mock('../../services/board/boardGovPass', () => ({ passGovContract: (...a: unknown[]) => mockPass(...a) }));
const mockVettingView = jest.fn();
jest.mock('../../services/board/boardDecisionBrief', () => ({ ...jest.requireActual('../../services/board/boardDecisionBrief'), loadVettingView: (...a: unknown[]) => mockVettingView(...a) }));
jest.mock('../../services/board/ticketStore', () => ({ getTicket: (...a: unknown[]) => mockGetTicket(...a) }));
jest.mock('../../services/board/boardStories', () => ({ ...jest.requireActual('../../services/board/boardStories'), loadStories: (...a: unknown[]) => mockStories(...a) }));
// IC1.4: the person's repos for the gov story prompts (boardStories.myRepos reads boardPresence.reposFor); mocked, never the database.
const mockRepos = jest.fn(async (..._a: unknown[]): Promise<Array<{ name: string; url: string }>> => []);
jest.mock('../../services/board/boardPresence', () => ({ ...jest.requireActual('../../services/board/boardPresence'), reposFor: (...a: unknown[]) => mockRepos(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { toStories } from '../../services/board/boardStories';

/** TB1.3 gov routes through the real board router: membership gate, the REAL viewer filter, resolve as the person. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const P1 = '33333333-3333-4333-8333-333333333333', P2 = '44444444-4444-4444-8444-444444444444';
const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[] };
const INTERN = { ...base, email: 'omolola@gmail.com', isApprover: false, govMember: true, govProjects: [P1] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, govMember: false, govProjects: [] as string[] };
const RAM = { ...base, email: 'ram@colaberry.com', isApprover: false, govTeam: true, govMember: false, govProjects: [] as string[], sections: ['gov_contracts'] };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const need = (key: string, o: object = {}) => ({ kind: 'fact', key, ask: `Answer ${key}`, why: 'w', usedIn: [], format: 'text', blocking: 'score', ...o });
const NEEDS = [need('fact:staff_count'), need('fact:pricing:hourly_rate'), need('gold:go_no_go', { kind: 'approval' })];

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); accessCalls.length = 0; accessAllows = true; setBoardReady(true); mockRetired.mockResolvedValue([]);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockNeeds.mockResolvedValue(NEEDS); mockResume.mockResolvedValue(undefined);
  mockDecided.mockResolvedValue(new Map()); mockLoadRubric.mockResolvedValue(null); mockSetDecision.mockResolvedValue(undefined);
  mockSaveRubric.mockResolvedValue('2026-12-03T12:00:00.000Z');
});
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/gov/work: my contracts, their stories with one turn, my open-need count', () => {
  it('only contracts I am a member of; stories from the solution_build track; count uses the intern filter', async () => {
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [
      { key: 'a', title: 'Herriman Work Orders', deliveryProjectId: P1, closeDate: '2026-12-12', daysLeft: 11 },
      { key: 'b', title: 'Not mine', deliveryProjectId: P2, closeDate: null, daysLeft: null }] });
    mockTracks.mockResolvedValue([{ delivery_project_id: P1, solution_student_project_id: 'sp1' }]);
    mockStories.mockResolvedValue(new Map([['sp1', toStories([{ id: 't', project_id: 'sp1', story_id: 'STORY-P1', title: 'Orient', status: 'not_started', position: 1, verified_at: null, blocked_by: null, due_on: null, release_key: 'r1' }])]]));
    const r = await request(app).get('/api/board/gov/work').set(as(INTERN));
    expect(r.status).toBe(200);
    expect(r.body.contracts).toHaveLength(1);
    expect(r.body.contracts[0]).toMatchObject({ deliveryProjectId: P1, openNeeds: 1 });
    expect(r.body.contracts[0].stories[0]).toMatchObject({ storyId: 'STORY-P1', isTurn: true });
    expect(r.body.contracts[0].stories[0].prompt).toContain('proposal-readiness stories for Herriman Work Orders');
    expect(r.body.contracts[0].stories[0].prompt).toContain('No repo is on file for me yet'); // IC1.4: none on file: ask, never guess
  });
  it('SW5.5 a contract I only review (no working role) is not on my list; the lookup is by my email and my member projects', async () => {
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [{ key: 'a', title: 'Herriman Work Orders', deliveryProjectId: P1, closeDate: null, daysLeft: null }] });
    mockTracks.mockResolvedValue([]); mockStories.mockResolvedValue(new Map());
    mockAssigned.mockResolvedValueOnce([]);
    const r = await request(app).get('/api/board/gov/work').set(as(INTERN));
    expect(r.status).toBe(200); expect(r.body.contracts).toEqual([]);
    expect(mockAssigned).toHaveBeenLastCalledWith('omolola@gmail.com', expect.arrayContaining([P1]));
  });
  it('GP5: a retired contract (own head no_bid) leaves my Work list; a failed retired read hides nothing', async () => {
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [
      { key: 'a', title: 'Online Learning Management System', deliveryProjectId: P1, closeDate: null, daysLeft: null },
      { key: 'b', title: 'Live', deliveryProjectId: P2, closeDate: null, daysLeft: null }] });
    mockAssigned.mockImplementation(async (_e: string, ids: string[]) => ids);
    mockTracks.mockResolvedValue([]); mockStories.mockResolvedValue(new Map());
    mockRetired.mockResolvedValueOnce([P1]);
    const BOTH = { ...INTERN, govProjects: [P1, P2] };
    const r = await request(app).get('/api/board/gov/work').set(as(BOTH));
    expect(r.body.contracts.map((c: { deliveryProjectId: string }) => c.deliveryProjectId)).toEqual([P2]);
    mockRetired.mockRejectedValueOnce(new Error('db'));
    const again = await request(app).get('/api/board/gov/work').set(as(BOTH));
    expect(again.body.contracts).toHaveLength(2);
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('gov_retired_read_failed'))).toBe(true);
  });
  it('a failing need count is logged and shown as null, never hidden', async () => {
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [{ key: 'a', title: 'H', deliveryProjectId: P1, closeDate: null, daysLeft: null }] });
    mockTracks.mockResolvedValue([]); mockStories.mockResolvedValue(new Map()); mockNeeds.mockRejectedValue(new Error('x'));
    const r = await request(app).get('/api/board/gov/work').set(as(INTERN));
    expect(r.body.contracts[0].openNeeds).toBeNull(); expect(errSpy).toHaveBeenCalled();
  });
});

describe('needs: members through the REAL access middleware, as themselves; approvers see everything', () => {
  it('an intern sees no pricing and no approvals; the access middleware ran with their email only', async () => {
    const r = await request(app).get(`/api/board/gov/${P1}/needs`).set(as(INTERN));
    expect(r.status).toBe(200);
    expect(r.body.needs.map((n: any) => n.key)).toEqual(['fact:staff_count']);
    expect(accessCalls).toEqual([{ admin: { email: 'omolola@gmail.com' }, projectId: P1 }]);
  });
  it('a project I am not a member of is a 404 before the middleware or any read', async () => {
    const r = await request(app).get(`/api/board/gov/${P2}/needs`).set(as(INTERN));
    expect(r.status).toBe(404); expect(accessCalls).toHaveLength(0); expect(mockNeeds).not.toHaveBeenCalled();
  });
  it('the real middleware still has the last word (membership revoked since sign-in)', async () => {
    accessAllows = false;
    expect((await request(app).get(`/api/board/gov/${P1}/needs`).set(as(INTERN))).status).toBe(404);
  });
  it('the approver sees pricing and approvals (the admin twin\'s list); a malformed id is 404', async () => {
    const r = await request(app).get(`/api/board/gov/${P2}/needs`).set(as(ALI));
    expect(r.body.needs).toHaveLength(3);
    expect((await request(app).get('/api/board/gov/nope/needs').set(as(ALI))).status).toBe(404);
  });
  it('GP2c: View as: ?as=<role> narrows the approver to that view (no pricing, no approvals); ?as=owner keeps everything', async () => {
    const keys = async (q: string) => (await request(app).get(`/api/board/gov/${P2}/needs${q}`).set(as(ALI))).body.needs.map((n: any) => n.key);
    expect(await keys('?as=gov_lead')).toEqual(['fact:staff_count']);
    expect(await keys('?as=')).toEqual(['fact:staff_count']);
    expect(await keys('?as=a&as=b')).toEqual(['fact:staff_count']);
    expect(await keys('?as=owner')).toHaveLength(3);
    expect(await keys('')).toHaveLength(3);
  });
  it('GP2d (4): a non-approver\'s needs carry no money in ask / why / options / suggestions / quote; an approver\'s are untouched', async () => {
    const money = need('fact:delivery_window', { ask: 'Confirm the NTE: 500,000 window', why: 'The contract value is 1,200,000',
      options: ['Total: 48,000', 'none'], suggestions: ['$90/hr'], source: { quote: 'ceiling of 2,000,000', file: 'rfp.pdf' } });
    mockNeeds.mockResolvedValue([need('fact:staff_count'), money]);
    const intern = (await request(app).get(`/api/board/gov/${P1}/needs`).set(as(INTERN))).body.needs.find((n: any) => n.key === 'fact:delivery_window');
    expect(intern).toMatchObject({ ask: '[pricing hidden]', why: '[pricing hidden]', options: ['[pricing hidden]', 'none'], suggestions: ['[pricing hidden]'],
      source: { quote: '[pricing hidden]', file: 'rfp.pdf' } });
    const viewed = (await request(app).get(`/api/board/gov/${P2}/needs?as=gov_lead`).set(as(ALI))).body.needs.find((n: any) => n.key === 'fact:delivery_window');
    expect(viewed.ask).toBe('[pricing hidden]');
    const ali = (await request(app).get(`/api/board/gov/${P2}/needs`).set(as(ALI))).body.needs.find((n: any) => n.key === 'fact:delivery_window');
    expect(ali.ask).toBe('Confirm the NTE: 500,000 window');
    expect(ali.source.quote).toBe('ceiling of 2,000,000');
  });
  it('GP2c: ?as= never widens an intern (?as=owner still hides pricing and approvals)', async () => {
    const r = await request(app).get(`/api/board/gov/${P1}/needs?as=owner`).set(as(INTERN));
    expect(r.body.needs.map((n: any) => n.key)).toEqual(['fact:staff_count']);
  });
});

describe('resolve: the portal rule for interns, canApprove for approvers, auto-resume after', () => {
  it('an intern cannot resolve a pricing key even by posting it directly (NeedNotVisible), and nothing is written', async () => {
    const r = await request(app).post(`/api/board/gov/${P1}/needs/fact:pricing:hourly_rate/resolve`).set(as(INTERN)).send({ value: '$90' });
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NeedNotVisible'); expect(mockResolve).not.toHaveBeenCalled();
  });
  it('an intern answer goes through resolveProjectNeed as them with canApprove false; unblocked docs resume', async () => {
    mockResolve.mockResolvedValue({ status: 200, body: { ok: true, unblocked: ['tech'] } });
    const r = await request(app).post(`/api/board/gov/${P1}/needs/fact:staff_count/resolve`).set(as(INTERN)).send({ value: '42', admin: true });
    expect(r.status).toBe(200);
    expect(mockResolve).toHaveBeenCalledWith(P1, 'fact:staff_count', { value: '42', fileRef: undefined, approve: undefined, note: undefined, record: undefined }, { email: 'omolola@gmail.com', canApprove: false });
    expect(mockResume).toHaveBeenCalledWith(P1, ['tech'], { identityId: null });
  });
  it('the approver resolves an approval with canApprove true; the service\'s own status passes through', async () => {
    mockResolve.mockResolvedValue({ status: 404, body: { error: 'Already resolved' } });
    const r = await request(app).post(`/api/board/gov/${P2}/needs/gold:go_no_go/resolve`).set(as(ALI)).send({ approve: true });
    expect(r.status).toBe(404); expect(mockResolve.mock.calls[0][3]).toEqual({ email: 'ali@colaberry.com', canApprove: true });
    expect(mockResume).not.toHaveBeenCalled();
  });
});

describe('collection form: built from MY visible needs; answers obey the same rule one by one', () => {
  it('GET returns an HTML draft of only the needs I may see', async () => {
    const r = await request(app).get(`/api/board/gov/${P1}/collection-form`).set(as(INTERN));
    expect(r.status).toBe(200); expect(r.body.needCount).toBe(1);
    expect(r.body.html).toContain('staff_count'); expect(r.body.html).not.toContain('hourly_rate');
  });
  it('POST: a hidden key is refused inside the batch, the rest still land, a thrown answer is a 500 row', async () => {
    mockResolve.mockResolvedValueOnce({ status: 200, body: { ok: true } }).mockRejectedValueOnce(new Error('db'));
    const r = await request(app).post(`/api/board/gov/${P1}/collection-form`).set(as(INTERN)).send({ answers: [
      { key: 'fact:pricing:hourly_rate', submission: { value: '$1' } }, { key: 'fact:staff_count', submission: { value: '42' } },
      { key: 'fact:staff_count', submission: { value: '43' } }] });
    expect(r.body).toEqual({ total: 3, resolved: 1, failed: 2, results: [
      { key: 'fact:pricing:hourly_rate', status: 403 }, { key: 'fact:staff_count', status: 200 }, { key: 'fact:staff_count', status: 500 }] });
  });
  it('POST with a malformed body is 400 and resolves nothing', async () => {
    expect((await request(app).post(`/api/board/gov/${P1}/collection-form`).set(as(INTERN)).send({ answers: [] })).status).toBe(400);
    expect(mockResolve).not.toHaveBeenCalled();
  });
});

describe('GET /api/board/gov/:projectId/brief: the live proposal dashboard (T006)', () => {
  const LINE = { key: 'a', title: 'Herriman Work Orders', agency: 'Herriman', stage: 'in_build', closeDate: '2026-12-06', daysLeft: 4,
    buildPct: null, verified: null, total: null, interns: [{ name: 'Omolola' }], deliveryProjectId: P1, updatedAt: null };
  beforeEach(() => {
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [LINE] });
    mockTracks.mockResolvedValue([]); mockView.mockResolvedValue({ proposalReadiness: { pct: 50, passing: 2, total: 4, extra: 1 } });
    mockGetTicket.mockResolvedValue({ url: 'https://3.basecamp.com/x/todolists/9' });
    mockVettingView.mockResolvedValue({ status: 'completed', verdict: 'pursue', coveragePct: 90, opportunity: { fitScore: 85 },
      fit: { capabilities: [{ name: 'LMS build', assessment: 'have', why: 'core' }] } });
  });
  it('a member: stage, waiting on Ali or Kes (an approval is open), but no pricing or approval text anywhere', async () => {
    const r = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(INTERN));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ title: 'Herriman Work Orders', priority: true, waitingOn: 'Ali or Kes', readiness: { pct: 50, passing: 2, total: 4 },
      ticketUrl: 'https://3.basecamp.com/x/todolists/9', stories: null });
    expect(r.body.needs.map((n: any) => n.key)).toEqual(['fact:staff_count']);
    expect(JSON.stringify(r.body)).not.toMatch(/pricing|hourly_rate|go_no_go/);
    expect(r.body.nextSteps).toContain('Waiting on Ali or Kes for 2 decisions');
    // The bid decision (score, gaps, value) is approvers only: an intern's Brief has none, and nothing is read for it.
    expect(r.body.decision).toBeUndefined();
    expect(mockVettingView).not.toHaveBeenCalled();
  });
  it('the gov team (Ram, not a member): the Brief opens with the bid decision, needs without pricing', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [LINE] });
    const r = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(RAM));
    expect(r.status).toBe(200);
    expect(r.body.decision).toMatchObject({ verdict: 'pursue' });
    expect(JSON.stringify(r.body.needs)).not.toMatch(/pricing|hourly_rate/);
  });
  it('the approver sees every need', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [LINE] });
    const r = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.needs).toHaveLength(3);
    // ...and the bid decision from the contract's saved vetting, keyed by its qualification key.
    expect(mockVettingView).toHaveBeenCalledWith('a');
    expect(r.body.decision).toMatchObject({ verdict: 'pursue', coveragePct: 90, bidScore: { band: 'go' }, counts: { have: 1, partial: 0, new: 0 } });
  });
  it('?view=team (what the board posts on the contract Basecamp list, interns follow it): no bid decision, no pricing or approvals, even for Ali', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [LINE] });
    const r = await request(app).get(`/api/board/gov/${P1}/brief?view=team`).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.title).toBe('Herriman Work Orders');
    expect(r.body.decision).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toMatch(/pricing|hourly_rate|go_no_go/);
    expect(mockVettingView).toHaveBeenCalled(); // read for the team identity, then dropped before it leaves
  });
  it('a failing source is null and logged; the rest of the Brief still shows', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockView.mockRejectedValue(new Error('x')); mockGetTicket.mockRejectedValue(new Error('y'));
    const r = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(INTERN));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ readiness: null, ticketUrl: null, waitingOn: 'Ali or Kes' });
    expect(warn.mock.calls.map((c) => String(c[0])).join()).toContain('board_gov_brief_source_failed');
    warn.mockRestore();
  });
  it('not a member: 404 before any read; a member project that is no longer a live contract: 404', async () => {
    expect((await request(app).get(`/api/board/gov/${P2}/brief`).set(as(INTERN))).status).toBe(404);
    expect(mockGovLines).not.toHaveBeenCalled();
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [] });
    expect((await request(app).get(`/api/board/gov/${P1}/brief`).set(as(INTERN))).status).toBe(404);
  });
});

describe('POST /api/board/gov/:projectId/ticket: the contract list, gov team only (T007; v1.40.0 one shared list)', () => {
  it('the gov team (Ram) opens or reaches the SAME shared list', async () => {
    mockGovTicket.mockResolvedValue({ kind: 'exists', url: 'https://bc/todos/5', follower: null, missing: [] });
    const r = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(RAM));
    expect(r.status).toBe(200); expect(r.body.url).toBe('https://bc/todos/5');
  });
  it('opened: 201 with the link and who could not be added; the clicker identity is passed through', async () => {
    mockGovTicket.mockResolvedValue({ kind: 'opened', url: 'https://bc/todos/5', follower: true, missing: ['x@y.com'] });
    const r = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(ALI));
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ url: 'https://bc/todos/5', already_open: false, follower: true, missing: ['x@y.com'] });
    expect(mockGovTicket).toHaveBeenCalledWith(expect.objectContaining({ email: 'ali@colaberry.com' }), P1);
  });
  it('already open: 200, already_open true', async () => {
    mockGovTicket.mockResolvedValue({ kind: 'exists', url: 'https://bc/todos/5', follower: null, missing: [] });
    const r = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(ALI));
    expect(r.status).toBe(200); expect(r.body.already_open).toBe(true);
  });
  it('an intern, even a member of the contract, gets 403 and nothing is opened', async () => {
    const r = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(INTERN));
    expect(r.status).toBe(403); expect(mockGovTicket).not.toHaveBeenCalled();
  });
  it('bad id or not a live contract: 404; Basecamp down: 502; a thrown store error: 500 with nothing leaked', async () => {
    expect((await request(app).post('/api/board/gov/not-a-uuid/ticket').set(as(ALI))).status).toBe(404);
    mockGovTicket.mockResolvedValue({ kind: 'not_found', message: 'No such live gov contract.' });
    expect((await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(ALI))).status).toBe(404);
    mockGovTicket.mockResolvedValue({ kind: 'failed', message: 'Basecamp did not open the contract list.' });
    const bad = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(ALI));
    expect(bad.status).toBe(502); expect(bad.body.error_class).toBe('UpstreamUnavailable');
    mockGovTicket.mockRejectedValue(new Error('db password=hunter2'));
    const boom = await request(app).post(`/api/board/gov/${P1}/ticket`).set(as(ALI));
    expect(boom.status).toBe(500); expect(JSON.stringify(boom.body)).not.toContain('hunter2');
  });
});

// 2026-12-03, Ali: "These aren't in build - We are still trying to decide on them. I'm expecting the brief update you just made for those."
describe('deciding gov contracts: the rubric Brief until Ali or Kes presses "We\'re bidding"', () => {
  const debtbook = require('../../services/board/__tests__/fixtures/debtbookRubric.json');
  const CONTRACT = { key: 'a', title: 'DebtBook', agency: 'TxDOT', stage: 'in_build', closeDate: '2026-12-10', daysLeft: 7,
    deliveryProjectId: P1, interns: [], priority: false };
  const stored = { ...debtbook, writtenBy: 'ali@colaberry.com', writtenAt: '2026-12-03T12:00:00.000Z' };

  it('the gov team Brief says deciding and carries the contract rubric (its own key); once decided it does not', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    mockLoadRubric.mockResolvedValue(stored);
    const r = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.deciding).toBe(true);
    expect(r.body.rubric).toMatchObject({ call: 'pass', writtenBy: 'ali@colaberry.com' });
    expect(mockLoadRubric).toHaveBeenCalledWith(`proj:${P1}`);
    mockDecided.mockResolvedValue(new Map([[P1, { by: 'ali@colaberry.com', at: 'x' }]]));
    expect((await request(app).get(`/api/board/gov/${P1}/brief`).set(as(ALI))).body.deciding).toBe(false);
  });
  it('an intern (member) and the posted team view never see the decision or the rubric', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    mockLoadRubric.mockResolvedValue(stored);
    const team = await request(app).get(`/api/board/gov/${P1}/brief?view=team`).set(as(ALI));
    expect(team.status).toBe(200);
    expect(team.body.rubric).toBeUndefined(); expect(team.body.deciding).toBeUndefined();
    mockGovLines.mockResolvedValue({ scope: 'member', contracts: [CONTRACT] });
    const intern = await request(app).get(`/api/board/gov/${P1}/brief`).set(as(INTERN));
    expect(intern.status).toBe(200);
    expect(intern.body.rubric).toBeUndefined(); expect(intern.body.deciding).toBeUndefined();
  });

  it('POST /decision: an approver decides (idempotent: twice is the same answer) and can undo', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    for (let i = 0; i < 2; i++) {
      const r = await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'bid' });
      expect(r.status).toBe(200); expect(r.body).toEqual({ deciding: false });
    }
    expect(mockSetDecision).toHaveBeenCalledWith(P1, 'bid', 'ali@colaberry.com');
    const back = await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'deciding' });
    expect(back.body).toEqual({ deciding: true });
    expect(mockSetDecision).toHaveBeenLastCalledWith(P1, 'deciding', 'ali@colaberry.com');
  });
  it('POST /decision: not an approver 403, no auth 401, bad body 400, not live 404, store error 500 with nothing leaked', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(RAM)).send({ decision: 'bid' })).status).toBe(403);
    // GV1.4 (Ali 2026-12-08: "Leave Kes out"): an approver who is not the gov decider (Kes) is refused too.
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as({ ...ALI, email: 'kes@colaberry.com' })).send({ decision: 'bid' })).status).toBe(403);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as({ ...ALI, email: 'kes@colaberry.com' })).send({ decision: 'pass', reason: 'no' })).status).toBe(403);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(INTERN)).send({ decision: 'bid' })).status).toBe(403);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).send({ decision: 'bid' })).status).toBe(401);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'maybe' })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({})).status).toBe(400);
    expect((await request(app).post('/api/board/gov/not-a-uuid/decision').set(as(ALI)).send({ decision: 'bid' })).status).toBe(404);
    expect((await request(app).post(`/api/board/gov/${P2}/decision`).set(as(ALI)).send({ decision: 'bid' })).status).toBe(404);
    expect(mockSetDecision).not.toHaveBeenCalled();
    mockSetDecision.mockRejectedValue(new Error('db password=hunter2'));
    const boom = await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'bid' });
    expect(boom.status).toBe(500); expect(JSON.stringify(boom.body)).not.toContain('hunter2');
  });

  // CC-20261203-462d: "Not bidding" (the cancel pathway).
  it('POST /decision pass: approvers only, a reason is required, the outcome is relayed, and a retry works after it left the board', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [] }); // already off the board: a retry must still reach the service
    mockPass.mockResolvedValue({ kind: 'passed', already: false, internsStoodDown: 1, ticket: 'completed', notDone: [] });
    const ok = await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: ' Product buy. ' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ passed: true, already: false, internsStoodDown: 1, ticket: 'completed', notDone: [] });
    expect(mockPass).toHaveBeenCalledWith(P1, ALI.email, 'Product buy.');
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass' })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: '   ' })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: 'x'.repeat(1001) })).status).toBe(400);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(RAM)).send({ decision: 'pass', reason: 'x' })).status).toBe(403);
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(INTERN)).send({ decision: 'pass', reason: 'x' })).status).toBe(403);
    expect(mockPass).toHaveBeenCalledTimes(1);
    mockPass.mockResolvedValue({ kind: 'not_found' });
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: 'x' })).status).toBe(404);
    mockPass.mockResolvedValue({ kind: 'no_identity' });
    expect((await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: 'x' })).status).toBe(409);
    mockPass.mockRejectedValue(new Error('db password=hunter2'));
    const boom = await request(app).post(`/api/board/gov/${P1}/decision`).set(as(ALI)).send({ decision: 'pass', reason: 'x' });
    expect(boom.status).toBe(500); expect(JSON.stringify(boom.body)).not.toContain('hunter2');
  });

  it('POST /rubric: the gov team saves it under the contract key; a resave replaces it', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    for (const who of [RAM, ALI]) {
      const r = await request(app).post(`/api/board/gov/${P1}/rubric`).set(as(who)).send(debtbook);
      expect(r.status).toBe(200); expect(r.body).toEqual({ saved: true, writtenAt: '2026-12-03T12:00:00.000Z' });
    }
    expect(mockSaveRubric).toHaveBeenCalledTimes(2);
    expect(mockSaveRubric).toHaveBeenLastCalledWith(`proj:${P1}`, expect.objectContaining({ call: 'pass' }), 'ali@colaberry.com');
  });
  it('POST /rubric: an intern 403, a bad shape 400 naming where, not live 404, store error 500', async () => {
    mockGovLines.mockResolvedValue({ scope: 'all', contracts: [CONTRACT] });
    expect((await request(app).post(`/api/board/gov/${P1}/rubric`).set(as(INTERN)).send(debtbook)).status).toBe(403);
    const bad = await request(app).post(`/api/board/gov/${P1}/rubric`).set(as(ALI)).send({ ...debtbook, call: 'maybe' });
    expect(bad.status).toBe(400); expect(bad.body.problems.join(' ')).toMatch(/call/);
    expect((await request(app).post(`/api/board/gov/${P2}/rubric`).set(as(ALI)).send(debtbook)).status).toBe(404);
    expect(mockSaveRubric).not.toHaveBeenCalled();
    mockSaveRubric.mockRejectedValue(new Error('db password=hunter2'));
    const boom = await request(app).post(`/api/board/gov/${P1}/rubric`).set(as(ALI)).send(debtbook);
    expect(boom.status).toBe(500); expect(JSON.stringify(boom.body)).not.toContain('hunter2');
  });
});
