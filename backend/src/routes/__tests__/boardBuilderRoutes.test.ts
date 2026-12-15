jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockDomains = jest.fn(), mockOwnerIds = jest.fn(), mockCandidates = jest.fn();
const mockLast = jest.fn(), mockProjectRepos = jest.fn();
const mockStories = jest.fn(), mockFindRequest = jest.fn(), mockRecorded = jest.fn(), mockMine = jest.fn(), mockTrack = jest.fn(), seen: Array<{ name: string; admin: unknown }> = [];
let nextErr: Error | null = null, rejectErr: Error | null = null;
const fakeHandler = (name: string) => (req: any, res: any, next: any) => {
  seen.push({ name, admin: req.admin });
  if (rejectErr) return Promise.reject(rejectErr);
  if (nextErr) { next(nextErr); return undefined; }
  res.json({ handled: name }); return undefined;
};
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
jest.mock('../../services/agentDomain/agentDomainProvisionedReader', () => ({
  loadMyDomains: (...a: unknown[]) => mockDomains(...a), resolveOwnerIdentityIds: (...a: unknown[]) => mockOwnerIds(...a) }));
jest.mock('../../services/agentDomain/candidateService', () => ({ listCandidates: (...a: unknown[]) => mockCandidates(...a) }));
jest.mock('../../services/agentDomain/recordedHumans', () => ({ resolveRecordedHumans: (...a: unknown[]) => mockRecorded(...a) }));
jest.mock('../../services/board/boardStories', () => ({ ...jest.requireActual('../../services/board/boardStories'), loadStories: (...a: unknown[]) => mockStories(...a) }));
// IC1.4: the person's repos for story prompts (boardStories.myRepos reads boardPresence.reposFor).
const mockRepos = jest.fn(async (..._a: unknown[]): Promise<Array<{ name: string; url: string }>> => []);
jest.mock('../../services/board/boardPresence', () => ({ ...jest.requireActual('../../services/board/boardPresence'), reposFor: (...a: unknown[]) => mockRepos(...a), reposForProjects: (...a: unknown[]) => mockProjectRepos(...a) }));
jest.mock('../../models/AgentDomainChangeRequest', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockFindRequest(...a) } }));
jest.mock('../../controllers/agentChangeRequestController', () => ({ handleFileChangeRequest: fakeHandler('file') }));
jest.mock('../../services/agentDomain/agentChangeRequestService', () => {
  class ActorNotResolvedError extends Error {}
  return { ActorNotResolvedError, listMyChangeRequests: (...a: unknown[]) => mockMine(...a) };
});
jest.mock('../../services/board/boardReplies', () => ({ loadLastMessages: (...a: unknown[]) => mockLast(...a) }));
jest.mock('../../services/board/boardTrack', () => ({ trackAgentRequest: (...a: unknown[]) => mockTrack(...a) }));
const mockResubmit = jest.fn();
jest.mock('../../services/board/requestResubmit', () => ({ resubmitRequest: (...a: unknown[]) => mockResubmit(...a) }));
const mockClose = jest.fn();
jest.mock('../../services/board/requestClose', () => ({ closeRequest: (...a: unknown[]) => mockClose(...a) }));
jest.mock('../../controllers/toolRequestDraftController', () => ({ handleDraftToolRequest: fakeHandler('draft') }));
jest.mock('../../controllers/toolRequestConversationController', () => ({
  handleListToolRequestMessages: fakeHandler('messages'), handlePostToolRequestMessage: fakeHandler('post_message') }));
jest.mock('../../controllers/toolRequestDecisionController', () => ({ handleListToolRequestDecisions: fakeHandler('decisions') }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { toStories } from '../../services/board/boardStories';

/** TB1.2 builder routes through the real board router: sign-in, gates, the SAME admin controllers (CC-20261130-u0st). */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const base = { name: 'x', known: true, sections: [], govMember: false, govProjects: [] as string[] };
const BUILDER = { ...base, email: 'builder@x.com', isApprover: false, agentDomains: ['admissions'] };
const GOV_INTERN = { ...base, email: 'gov@x.com', isApprover: false, agentDomains: [] as string[], govMember: true, govProjects: ['p1'] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, agentDomains: [] as string[] };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const RID = '22222222-2222-4222-8222-222222222222';

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); mockProjectRepos.mockResolvedValue(new Map()); seen.length = 0; nextErr = null; rejectErr = null; setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/builder: my domains, stories with one turn and a prompt, my candidates', () => {
  it('reads only MY domains (My Domain definition) and passes only those keys to listCandidates', async () => {
    mockOwnerIds.mockResolvedValue(['om1']);
    mockDomains.mockResolvedValue([{ domain_key: 'admissions', student_project_id: 'sp1', stage: 'building' }]);
    mockStories.mockResolvedValue(new Map([['sp1', toStories([{ id: 't1', project_id: 'sp1', story_id: 'L0-CHOOSE', title: 'Choose', status: 'not_started', position: 1, verified_at: null, blocked_by: null, due_on: null, release_key: null }])]]));
    mockCandidates.mockResolvedValue({ candidates: [{ id: 'c1' }], reason: 'ok', scoped_to_domains: ['admissions'] });
    const r = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(r.status).toBe(200);
    expect(mockDomains).toHaveBeenCalledWith(expect.anything(), 'builder@x.com', ['om1']);
    expect(mockCandidates).toHaveBeenCalledWith(['admissions']);
    expect(r.body.domains[0]).toMatchObject({ key: 'admissions', projectId: 'sp1' });
    expect(r.body.domains[0].stories[0]).toMatchObject({ storyId: 'L0-CHOOSE', isTurn: true });
    expect(r.body.domains[0].stories[0].prompt).toContain('Story L0-CHOOSE');
  });
  it('IC1.4 + IC1.5: the prompt names my repo, and the L0 getting-ready steps of a capability come back as one row', async () => {
    mockOwnerIds.mockResolvedValue(['om1']);
    mockDomains.mockResolvedValue([{ domain_key: 'executive', student_project_id: 'sp1', stage: 'building' }]);
    mockProjectRepos.mockResolvedValue(new Map([['sp1', { name: 'bea/agent', url: 'https://github.com/bea/agent.git' }]]));
    const C = 'executive.CAP.daily_executive_briefing.';
    const r0 = (id: string, n: number) => ({ id: 't' + n, project_id: 'sp1', story_id: C + id, title: 'Daily executive briefing · 0.' + n, status: 'not_started', position: n, verified_at: null, blocked_by: null, due_on: null, release_key: null });
    mockStories.mockResolvedValue(new Map([['sp1', toStories([r0('L0-CHOOSE', 1), r0('L0-SCOPE-SHEET', 2), r0('L0-ASK-FOR-A-SCREEN', 3), r0('L1-BY-HAND', 4)])]]));
    mockCandidates.mockResolvedValue({ candidates: [], reason: 'ok', scoped_to_domains: ['executive'] });
    const r = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(r.status).toBe(200);
    const st = r.body.domains[0].stories;
    expect(st.map((s: { title: string }) => s.title)).toEqual(['Get ready: Daily executive briefing (0 of 3 done)', 'Daily executive briefing · 0.4']);
    expect(st[0].prompt).toContain('My repo: https://github.com/bea/agent.git');
    // The repo read failing costs only the repo line, never the list.
    mockProjectRepos.mockRejectedValueOnce(new TypeError('db down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const again = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(again.status).toBe(200);
    expect(again.body.domains[0].stories[0].prompt).toContain('the repo is the one this story belongs to');
    warn.mockRestore();
  });

  it('2026-12-13: an agent project without its own repo cannot start; with one, the prompt names that repo', async () => {
    mockOwnerIds.mockResolvedValue(['om1']);
    mockDomains.mockResolvedValue([{ domain_key: 'executive', student_project_id: 'sp1', stage: 'discovery' }]);
    mockRepos.mockResolvedValue([{ name: 'bea/other', url: 'https://github.com/bea/other.git' }]);
    mockStories.mockResolvedValue(new Map([['sp1', toStories([{ id: 't1', project_id: 'sp1', story_id: 'executive.STORY-000', title: 'Build your Command Center', status: 'not_started', position: 1, verified_at: null, blocked_by: null, due_on: null, release_key: null }])]]));
    mockCandidates.mockResolvedValue({ candidates: [], reason: 'ok', scoped_to_domains: ['executive'] });
    mockProjectRepos.mockResolvedValue(new Map());
    const none = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(none.status).toBe(200);
    expect(mockProjectRepos).toHaveBeenCalledWith(['sp1']);
    expect(none.body.domains[0].repo).toBeNull();
    // 2026-12-15: the builder's OTHER repo is never named for a project that has none of its own.
    expect(JSON.stringify(none.body)).not.toContain('bea/other');
    expect(none.body.domains[0].stories[0].prompt).toContain('No repo is on file for me yet: do not guess one');
    expect(none.body.domains[0].workTabs.find((t: { kind: string }) => t.kind === 'story000')).toMatchObject({ open: false, why: expect.stringContaining('no git repo') });
    mockProjectRepos.mockResolvedValue(new Map([['sp1', { name: 'bea/exec-agent', url: 'https://github.com/bea/exec-agent.git' }]]));
    const has = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(has.body.domains[0].repo).toEqual({ name: 'bea/exec-agent', url: 'https://github.com/bea/exec-agent.git' });
    const s0 = has.body.domains[0].workTabs.find((t: { kind: string }) => t.kind === 'story000');
    expect(s0).toMatchObject({ open: true, why: null });
    expect(s0.prompt).toContain('https://github.com/bea/exec-agent.git');
    expect(s0.prompt).not.toContain('bea/other');
    // The project-repo read failing closes the tabs (fail closed) and is logged; the page still loads.
    mockProjectRepos.mockRejectedValueOnce(new TypeError('db down'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const down = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(down.status).toBe(200);
    expect(down.body.domains[0].workTabs[0]).toMatchObject({ open: false, why: expect.stringContaining('Could not check') });
    expect(warn.mock.calls.some((c) => String(c[0]).includes('board_builder_project_repo_failed'))).toBe(true);
    warn.mockRestore();
  });
  it('a person who builds nothing gets 403 and nothing is read (gate: requireBuilder)', async () => {
    const r = await request(app).get('/api/board/builder').set(as(GOV_INTERN));
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotABuilder'); expect(mockDomains).not.toHaveBeenCalled();
  });
  it('a failing read is a 500 that leaks nothing', async () => {
    mockOwnerIds.mockRejectedValue(new Error('db at 10.0.0.9'));
    const r = await request(app).get('/api/board/builder').set(as(BUILDER));
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('10.0.0.9');
  });
});

describe('requests go through the SAME admin controllers, as the signed-in person and nothing more', () => {
  it('file and draft reach their controllers with admin = { email } only (no role, no section)', async () => {
    for (const [verb, path, name] of [['post', '/api/board/builder/requests', 'file'], ['post', '/api/board/builder/requests/draft', 'draft']] as const) {
      const r = await (request(app) as any)[verb](path).set(as(BUILDER)).send({});
      expect(r.body).toEqual({ handled: name });
    }
    expect(seen.map((s) => s.admin)).toEqual([{ email: 'builder@x.com' }, { email: 'builder@x.com' }]);
  });
  it('my requests: listMyChangeRequests as me, each with where it stands and whose turn (no messages in the list)', async () => {
    mockMine.mockResolvedValue([{ id: 'r1', kind: 'tool', requested_by_identity: 'builder@x.com' }]);
    mockLast.mockResolvedValue(new Map([['r1', { by: 'team', at: '2026-12-01T10:00:00.000Z' }]]));
    const TRACK = { kind: 'tool', id: 'r1', title: 'CRM tool', domainKey: 'admissions', status: 'submitted', requestedAt: null,
      whereItStands: 'Waiting for a decision. Nobody has responded yet.', turn: 'approver', decisions: [], messages: [], buildEvents: [] };
    mockTrack.mockResolvedValue(TRACK);
    const r = await request(app).get('/api/board/builder/requests').set(as(BUILDER));
    expect(r.body).toEqual({ requests: [TRACK] });
    expect(mockMine).toHaveBeenCalledWith(expect.anything(), 'builder@x.com');
    // One batch read for the "Ali replied" signal, handed to each row rather than read per row.
    expect(mockLast).toHaveBeenCalledWith(new Map([['r1', 'builder@x.com']]));
    expect(mockTrack).toHaveBeenCalledWith({ id: 'r1', kind: 'tool', requested_by_identity: 'builder@x.com' },
      { withMessages: false, lastMessage: { by: 'team', at: '2026-12-01T10:00:00.000Z' } });
  });
  it('my requests when the reply signal cannot be read: the list still comes back, without the signal', async () => {
    mockMine.mockResolvedValue([{ id: 'r1', kind: 'tool', requested_by_identity: 'builder@x.com' }]);
    mockLast.mockRejectedValue(new Error('db down'));
    mockTrack.mockResolvedValue({ kind: 'tool', id: 'r1', title: 'CRM tool', domainKey: 'admissions', status: 'submitted', requestedAt: null,
      whereItStands: 'w', turn: 'approver', decisions: [], messages: [], buildEvents: [] });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await request(app).get('/api/board/builder/requests').set(as(BUILDER));
    expect(r.status).toBe(200); expect(r.body.requests).toHaveLength(1);
    expect(mockTrack).toHaveBeenCalledWith(expect.anything(), { withMessages: false, lastMessage: null });
    expect(String(warn.mock.calls[0][0])).toContain('board_last_messages_failed');
    warn.mockRestore();
  });
  it('my requests when my email is no recorded human: 403 with the service reason', async () => {
    const { ActorNotResolvedError } = jest.requireMock('../../services/agentDomain/agentChangeRequestService');
    mockMine.mockRejectedValue(new ActorNotResolvedError('No recorded human for this email.'));
    const r = await request(app).get('/api/board/builder/requests').set(as(BUILDER));
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('ActorNotResolvedError');
  });
  it('a non-builder cannot file, draft or list (403 before any controller runs)', async () => {
    for (const [verb, path] of [['post', '/api/board/builder/requests'], ['post', '/api/board/builder/requests/draft'], ['get', '/api/board/builder/requests']] as const) {
      expect((await (request(app) as any)[verb](path).set(as(GOV_INTERN)).send({})).status).toBe(403);
    }
    expect(seen).toHaveLength(0);
  });
  it('signed out: 401 and no controller runs', async () => {
    expect((await request(app).post('/api/board/builder/requests').send({})).status).toBe(401); expect(seen).toHaveLength(0);
  });
});

describe('messages and decisions: the requester of THAT row, or an approver (the one widening)', () => {
  it('the requester reads and replies; their identity is matched as a recorded human', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-builder' });
    mockRecorded.mockResolvedValue(['om-builder']);
    for (const [verb, path, name] of [['get', 'messages', 'messages'], ['post', 'messages', 'post_message'], ['get', 'decisions', 'decisions']] as const) {
      const r = await (request(app) as any)[verb](`/api/board/builder/requests/${RID}/${path}`).set(as(BUILDER)).send({ body: 'hi' });
      expect(r.body).toEqual({ handled: name });
    }
  });
  it('someone else\'s request is a 404 indistinguishable from a missing one; no controller runs', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-other' });
    mockRecorded.mockResolvedValue(['om-builder']);
    const r = await request(app).get(`/api/board/builder/requests/${RID}/messages`).set(as(BUILDER));
    mockFindRequest.mockResolvedValue(null);
    const r2 = await request(app).get(`/api/board/builder/requests/${RID}/messages`).set(as(BUILDER));
    expect([r.status, r2.status]).toEqual([404, 404]); expect(r.body).toEqual(r2.body); expect(seen).toHaveLength(0);
  });
  it('an approver reads any request; a malformed id is 404 before any read', async () => {
    expect((await request(app).get(`/api/board/builder/requests/${RID}/messages`).set(as(ALI))).body).toEqual({ handled: 'messages' });
    expect(mockFindRequest).not.toHaveBeenCalled();
    expect((await request(app).get('/api/board/builder/requests/nope/messages').set(as(BUILDER))).status).toBe(404);
  });
  it('a controller that calls next(err) ends in the board error handler: 500, the safe sentence, nothing leaked', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-builder' });
    mockRecorded.mockResolvedValue(['om-builder']);
    nextErr = new Error('secret 10.2.2.2');
    const r = await request(app).get(`/api/board/builder/requests/${RID}/messages`).set(as(BUILDER));
    expect(r.status).toBe(500); expect(r.body).toEqual({ error: 'The board could not do that just now. Try again in a minute.' });
    expect(JSON.stringify(r.body)).not.toContain('10.2.2.2'); expect(seen).toHaveLength(1);
  });
  it('a controller whose promise REJECTS is caught by asBoardPerson and ends in the same safe 500', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-builder' });
    mockRecorded.mockResolvedValue(['om-builder']);
    rejectErr = new Error('secret 10.3.3.3');
    const r = await request(app).post(`/api/board/builder/requests/${RID}/messages`).set(as(BUILDER)).send({ body: 'x' });
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('10.3.3.3');
  });
  it('the owner check failing (database down) is a 500 that leaks nothing', async () => {
    mockFindRequest.mockRejectedValue(new Error('pg 10.1.1.1 down'));
    const r = await request(app).get(`/api/board/builder/requests/${RID}/messages`).set(as(BUILDER));
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('10.1.1.1');
  });
});

describe('POST /api/board/builder/requests/:id/resubmit (Update & resubmit, 2026-12-02)', () => {
  const url = `/api/board/builder/requests/${RID}/resubmit`;
  beforeEach(() => { mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-builder' }); mockRecorded.mockResolvedValue(['om-builder']); });

  it('the requester resubmits: 200 with what changed; the body reaches the service as validated', async () => {
    mockResubmit.mockResolvedValue({ kind: 'resubmitted', changed: ['description', 'purpose'], parts: 1 });
    const r = await request(app).post(url).set(as(BUILDER)).send({ description: '  new  ', tool_request: { purpose: 'Read the CRM', needed_by: '2026-12-20' } });
    expect(r.status).toBe(200); expect(r.body).toEqual({ changed: ['description', 'purpose'], parts: 1, stage: 'you' });
    expect(mockResubmit).toHaveBeenCalledWith(RID, 'builder@x.com', { description: 'new', tool_request: { purpose: 'Read the CRM', needed_by: '2026-12-20' } });
  });

  it('invalid or unknown fields are a 400 and the service never runs', async () => {
    // Shape and limits come from the FILING schema; content rules (task_key shape, capability, dates, one tool) are the
    // filing gate's, applied in the service (requestResubmit.test.ts runs the real gate).
    for (const body of [{ title: 'x' }, { bogus: 1 }, { tool_request: { agent_id: '11111111-2222-3333-4444-555555555555' } },
      { tool_request: { tool_name: 'x'.repeat(121) } }, { tool_request: { reads: 'crm' } }, { tool_request: { writes: 'yes' } },
      { tool_request: { run_frequency: 'hourly-ish' } }, { tool_request: { nope: 1 } }]) {
      const r = await request(app).post(url).set(as(BUILDER)).send(body);
      expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError');
    }
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('service refusals map to 404 / 403 / 409 / 400 with the reason', async () => {
    for (const [kind, status] of [['not_found', 404], ['not_requester', 403], ['not_waiting', 409], ['nothing_changed', 400], ['invalid', 400]] as const) {
      mockResubmit.mockResolvedValueOnce({ kind, message: 'because ' + kind });
      const r = await request(app).post(url).set(as(BUILDER)).send({ description: 'x' });
      expect(r.status).toBe(status); expect(r.body).toEqual({ error: 'because ' + kind, error_class: 'ResubmitRefused' });
    }
  });

  it('a request filed by someone else is 404 and the service never runs; signed out is 401', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-other' });
    expect((await request(app).post(url).set(as(BUILDER)).send({ description: 'x' })).status).toBe(404);
    expect((await request(app).post(url).send({ description: 'x' })).status).toBe(401);
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('a service that throws is a logged 500 that leaks nothing', async () => {
    mockResubmit.mockRejectedValue(new Error('pg 10.9.9.9 deadlock'));
    const r = await request(app).post(url).set(as(BUILDER)).send({ description: 'x' });
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('10.9.9.9');
  });
});

describe('POST /api/board/builder/requests/:id/close (Basecamp 10604723940)', () => {
  const url = `/api/board/builder/requests/${RID}/close`;
  it('the requester closes their own; an approver closes anyone\'s; pressing again is the same answer', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'om-b' }); mockRecorded.mockResolvedValue(['om-b']);
    mockClose.mockResolvedValueOnce({ kind: 'closed' }).mockResolvedValueOnce({ kind: 'already' }).mockResolvedValueOnce({ kind: 'closed' });
    const a = await request(app).post(url).set(as(BUILDER)).send({ note: ' live since Dec 14 ' });
    expect([a.status, a.body]).toEqual([200, { closed: true, already: false }]);
    expect(mockClose).toHaveBeenCalledWith(RID, 'builder@x.com', 'live since Dec 14');
    expect((await request(app).post(url).set(as(BUILDER)).send({})).body).toEqual({ closed: true, already: true });
    expect((await request(app).post(url).set(as(ALI))).status).toBe(200);
  });
  it('someone else\'s request is a 404, no sign-in is a 401, a bad body is a 400: nothing is recorded', async () => {
    mockFindRequest.mockResolvedValue({ id: RID, requested_by_identity: 'someone-else' }); mockRecorded.mockResolvedValue(['om-b']);
    expect((await request(app).post(url).set(as(BUILDER)).send({})).status).toBe(404);
    mockVerifyBoard.mockResolvedValue(null);
    expect((await request(app).post(url).send({})).status).toBe(401);
    expect((await request(app).post(url).set(as(ALI)).send({ event: 'started_build' })).status).toBe(400);
    expect((await request(app).post(url).set(as(ALI)).send({ note: 'x'.repeat(501) })).status).toBe(400);
    expect(mockClose).not.toHaveBeenCalled();
  });
  it('not approved is a 409 with the reason; a failure is a 500 without its details', async () => {
    mockClose.mockResolvedValueOnce({ kind: 'not_approved', message: 'Only an approved request can be closed as done.' });
    const r = await request(app).post(url).set(as(ALI)).send({});
    expect([r.status, r.body.error]).toEqual([409, 'Only an approved request can be closed as done.']);
    mockClose.mockRejectedValueOnce(new Error('db secret'));
    const f = await request(app).post(url).set(as(ALI)).send({});
    expect(f.status).toBe(500); expect(JSON.stringify(f.body)).not.toContain('secret');
  });
});
