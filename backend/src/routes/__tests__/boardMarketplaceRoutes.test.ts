jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
const mockWork = jest.fn(), mockQueries = jest.fn(), mockExists = jest.fn(), mockPaste = jest.fn(), mockDetail = jest.fn(), mockStatus = jest.fn();
jest.mock('../../services/marketplace/marketplaceBoard', () => ({
  ...jest.requireActual('../../services/marketplace/marketplaceBoard'),
  workList: (...a: unknown[]) => mockWork(...a), listQueries: (...a: unknown[]) => mockQueries(...a),
  queryExists: (...a: unknown[]) => mockExists(...a), pasteAndScore: (...a: unknown[]) => mockPaste(...a),
  briefView: (...a: unknown[]) => mockDetail(...a), setStatus: (...a: unknown[]) => mockStatus(...a),
}));
const mockEnsure = jest.fn(), mockPostBrief = jest.fn();
jest.mock('../../services/marketplace/marketplaceTicketIo', () => ({
  ensureMarketplaceTicket: (...a: unknown[]) => mockEnsure(...a), postMarketplaceBrief: (...a: unknown[]) => mockPostBrief(...a),
}));
const mockDraft = jest.fn();
jest.mock('../../services/marketplace/draftProposalIo', () => ({ draftProposal: (...a: unknown[]) => mockDraft(...a) }));
const mockSync = jest.fn(), mockGetOpp = jest.fn();
jest.mock('../../services/marketplace/marketplaceSyncIo', () => ({ syncOpportunity: (...a: unknown[]) => mockSync(...a) }));
const mockLadder = jest.fn(), mockMetrics = jest.fn();
jest.mock('../../services/marketplace/marketplaceMetricsIo', () => ({ loadMetrics: (...a: unknown[]) => mockMetrics(...a) }));
jest.mock('../../services/marketplace/buildLadderIo', () => ({ writeLadder: (...a: unknown[]) => mockLadder(...a) }));
jest.mock('../../services/marketplace/opportunityRepo', () => ({ ...jest.requireActual('../../services/marketplace/opportunityRepo'), getOpportunity: (...a: unknown[]) => mockGetOpp(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { PasteParseError } from '../../services/marketplace/pasteParser';
import { OpportunityNotFoundError } from '../../services/marketplace/opportunityRepo';
import { IllegalTransitionError } from '../../services/marketplace/opportunityStatus';

/** MK2.1 through the REAL board router: requireBoard at the mount, requireApprover on every marketplace route. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: false, govProjects: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true };
const INTERN = { ...base, email: 'omolola@gmail.com', isApprover: false };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };

const OP = '11111111-1111-4111-8111-111111111111', Q = '22222222-2222-4222-8222-222222222222';
const card = { id: OP, source: 'upwork', sourceJobId: '~01', url: 'https://www.upwork.com/jobs/~01', title: 'Fake RAG build', budgetType: 'fixed',
  budgetMin: 6000, budgetMax: 6000, proposalsCount: 4, status: 'scored', score: 74, band: 'go', bcListUrl: null, pulledBy: 'ali@colaberry.com',
  postedAt: null, createdAt: '2026-12-06T12:00:00.000Z', contentExpired: false };
const det = { ...card, description: 'fake', skills: ['llm'], client: null, scoreBreakdown: [], matchedServiceIds: [], matchedCaseStudyIds: [], updatedAt: '2026-12-06T12:00:00.000Z' };

const CHECKS = { wordCount: 120, inventedNumbers: [], priceViolations: [], milestonePricesReset: 0, droppedCitations: 0, removedLinks: 0, copiedJobText: false,
  dashesFixed: 0, spellingFixed: 0, aiRestriction: { restricted: false, overriddenBy: null }, regenerated: false };
const DRAFTED = { kind: 'drafted', version: 1, resumed: false, pending: [], checks: CHECKS,
  draft: { coverLetter: 'Your team needs answers from its documents.', deliveredBy: 'the Colaberry delivery team',
    milestones: [{ name: 'Build', weeks: 4, price: '[PRICE: Ali to set]' }], screeningAnswers: [], citations: [] } };

const METRICS = { stages: [{ key: 'pull_scored', label: 'Pull to scored', medianMinutes: null, n: 0 }], counts: {}, submitted: 0,
  winRate: { value: null, won: 0, lost: 0 }, avgWonValue: null, builds: { medianHours: null, n: 0, items: [] } };
const LADDERED = { kind: 'written', groups: 3, todos: 10, url: 'https://3.basecamp.com/3945211/buckets/49814305/todolists/9' };
const SYNCED = { pending: 0, failures: 0, outOfSync: false, written: 2 };

const ROUTES: Array<[string, string, object | null]> = [ // GET rows carry null: a 2-element row makes jest pass `done` as the 3rd arg
  ['get', '/api/board/marketplace/work', null],
  ['get', '/api/board/marketplace/queries', null],
  ['post', '/api/board/marketplace/pull', { queryId: Q }],
  ['post', '/api/board/marketplace/paste', { text: 'Job' }],
  ['get', `/api/board/marketplace/${OP}/brief`, null],
  ['post', `/api/board/marketplace/${OP}/status`, { to: 'submitted' }],
  ['post', `/api/board/marketplace/${OP}/ticket`, {}],
  ['post', `/api/board/marketplace/${OP}/brief-post`, {}],
  ['post', `/api/board/marketplace/${OP}/draft`, {}],
  ['post', `/api/board/marketplace/${OP}/sync`, {}],
  ['post', `/api/board/marketplace/${OP}/ladder`, {}],
  ['get', '/api/board/marketplace/metrics', null],
];
const call = (m: string, p: string, body?: object | null) => (m === 'get' ? request(app).get(p) : request(app).post(p).send(body ?? {}));

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockWork.mockResolvedValue([card]); mockQueries.mockResolvedValue([]); mockExists.mockResolvedValue(true);
  mockPaste.mockResolvedValue({ opportunity: det, inserted: true, scored: true, scoreNote: null });
  mockEnsure.mockResolvedValue({ kind: 'opened', url: 'https://3.basecamp.com/3945211/buckets/49814305/todolists/9', pending: [] });
  mockPostBrief.mockResolvedValue('posted');
  mockDraft.mockResolvedValue(DRAFTED);
  mockLadder.mockResolvedValue(LADDERED); mockMetrics.mockResolvedValue(METRICS); mockSync.mockResolvedValue(SYNCED); mockGetOpp.mockResolvedValue({ id: OP });
  mockDetail.mockResolvedValue({ opportunity: det, brief: { title: 'Upwork job: Fake', headline: 'Go at 74/100.', html: '<!doctype html>' } }); mockStatus.mockResolvedValue({ from: 'opened', to: 'submitted', same: false }); // real machine: opened -> submitted (scored -> submitted is 409)
});
afterEach(() => errSpy.mockRestore());

describe('the gate on every marketplace route', () => {
  it.each(ROUTES)('%s %s: no token 401', async (m, p, body) => {
    expect((await call(m, p, body)).status).toBe(401);
  });
  it.each(ROUTES)('%s %s: a non-approver board user gets 403 and nothing is read or written', async (m, p, body) => {
    const r = await call(m, p, body).set(as(INTERN));
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('NotAnApprover');
    for (const f of [mockWork, mockQueries, mockExists, mockPaste, mockDetail, mockStatus, mockEnsure, mockPostBrief, mockDraft, mockSync, mockLadder, mockMetrics]) expect(f).not.toHaveBeenCalled();
  });
  it.each(ROUTES)('%s %s: an approver gets a 2xx', async (m, p, body) => {
    const r = await call(m, p, body).set(as(ALI));
    expect(r.status).toBeGreaterThanOrEqual(200);
    expect(r.status).toBeLessThan(300);
  });
});

describe('GET /work', () => {
  it('go + look by default, all bands with ?all=1', async () => {
    const r = await request(app).get('/api/board/marketplace/work').set(as(ALI));
    expect(r.body.opportunities).toEqual([card]);
    expect(mockWork).toHaveBeenLastCalledWith(false);
    await request(app).get('/api/board/marketplace/work?all=1').set(as(ALI));
    expect(mockWork).toHaveBeenLastCalledWith(true);
  });
  it('an empty list is 200 with no opportunities', async () => {
    mockWork.mockResolvedValue([]);
    const r = await request(app).get('/api/board/marketplace/work').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ opportunities: [] });
  });
  it('an unknown query parameter is 400', async () => {
    expect((await request(app).get('/api/board/marketplace/work?all=yes').set(as(ALI))).status).toBe(400);
    expect((await request(app).get('/api/board/marketplace/work?x=1').set(as(ALI))).status).toBe(400);
  });
  it('a database failure is a logged 500 with board copy, no internals', async () => {
    mockWork.mockRejectedValue(new Error('connection refused at 10.0.0.1'));
    const r = await request(app).get('/api/board/marketplace/work').set(as(ALI));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
    expect(errSpy).toHaveBeenCalled();
  });
});

describe('POST /pull: the adapter is off until Upwork consents', () => {
  it('200 disabled:true with a message pointing to Paste', async () => {
    const r = await request(app).post('/api/board/marketplace/pull').set(as(ALI)).send({ queryId: Q });
    expect(r.status).toBe(200);
    expect(r.body.disabled).toBe(true);
    expect(r.body.message).toMatch(/Paste/);
  });
  it('400 on a malformed body, 404 on an unknown saved search', async () => {
    expect((await request(app).post('/api/board/marketplace/pull').set(as(ALI)).send({ queryId: 'nope' })).status).toBe(400);
    mockExists.mockResolvedValue(false);
    expect((await request(app).post('/api/board/marketplace/pull').set(as(ALI)).send({ queryId: Q })).status).toBe(404);
  });
});

describe('POST /paste', () => {
  it('first paste 201, the same job again 200 with the same id; the person is the signed-in board user', async () => {
    const a = await request(app).post('/api/board/marketplace/paste').set(as(ALI)).send({ text: 'Fake job', platform: 'upwork' });
    expect(a.status).toBe(201);
    expect(mockPaste).toHaveBeenLastCalledWith({ text: 'Fake job', platform: 'upwork' }, 'ali@colaberry.com');
    mockPaste.mockResolvedValue({ opportunity: det, inserted: false, scored: true, scoreNote: null });
    const b = await request(app).post('/api/board/marketplace/paste').set(as(ALI)).send({ text: 'Fake job', platform: 'upwork' });
    expect(b.status).toBe(200);
    expect(b.body.opportunity.id).toBe(a.body.opportunity.id);
  });
  it('400: nothing pasted, an unknown field, an unknown platform, more than 100,000 characters', async () => {
    for (const body of [{}, { text: '   ' }, { text: 'x', extra: 1 }, { text: 'x', platform: 'fiverr' }, { text: 'x'.repeat(100_001) }]) {
      expect((await request(app).post('/api/board/marketplace/paste').set(as(ALI)).send(body)).status).toBe(400);
    }
    expect(mockPaste).not.toHaveBeenCalled();
  });
  it('a parser rejection is 400 with its message', async () => {
    mockPaste.mockRejectedValue(new PasteParseError('That link is not a job page.'));
    const r = await request(app).post('/api/board/marketplace/paste').set(as(ALI)).send({ url: 'https://example.com' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('That link is not a job page.');
  });
});

describe('GET /:id/brief', () => {
  it('200 with the opportunity; 404 for an unknown or malformed id', async () => {
    const ok = await request(app).get(`/api/board/marketplace/${OP}/brief`).set(as(ALI));
    expect(ok.body.opportunity.id).toBe(OP);
    expect(ok.body.brief.html).toContain('<!doctype html>');
    mockDetail.mockResolvedValue(null);
    expect((await request(app).get(`/api/board/marketplace/${OP}/brief`).set(as(ALI))).status).toBe(404);
    expect((await request(app).get('/api/board/marketplace/not-a-uuid/brief').set(as(ALI))).status).toBe(404);
    expect(mockDetail).toHaveBeenCalledTimes(2); // the malformed id never reached the read
  });
});

describe('POST /:id/status', () => {
  it('records the signed-in person as the actor', async () => {
    const r = await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'submitted', note: 'sent on Upwork' });
    expect(r.status).toBe(200);
    expect(mockStatus).toHaveBeenCalledWith(OP, 'submitted', 'ali@colaberry.com', 'sent on Upwork');
  });
  it('setting the same status twice is 200 same:true', async () => {
    mockStatus.mockResolvedValue({ from: 'submitted', to: 'submitted', same: true });
    const r = await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'submitted' });
    expect(r.body).toMatchObject({ from: 'submitted', to: 'submitted', same: true });
  });
  it('409 on an illegal transition, 404 on an unknown id', async () => {
    mockStatus.mockRejectedValue(new IllegalTransitionError('new', 'won', 'not an allowed edge'));
    const a = await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'won' });
    expect(a.status).toBe(409);
    expect(a.body.error_class).toBe('IllegalTransition');
    mockStatus.mockRejectedValue(new OpportunityNotFoundError(OP));
    expect((await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'won' })).status).toBe(404);
  });
  it('400 for a status a person does not set here (opened, scored, drafting) or an unknown one', async () => {
    for (const to of ['opened', 'scored', 'drafting', 'building', 'paid']) {
      expect((await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to })).status).toBe(400);
    }
    expect(mockStatus).not.toHaveBeenCalled();
  });
});

describe('MK3.1: the Basecamp status sync', () => {
  it('a status change runs the sync and returns its result', async () => {
    const r = await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'submitted' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ from: 'opened', to: 'submitted', same: false, sync: SYNCED });
    expect(mockSync).toHaveBeenCalledWith(OP);
  });
  it('a sync that throws never fails the status change: 200 with sync null, logged', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockSync.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app).post(`/api/board/marketplace/${OP}/status`).set(as(ALI)).send({ to: 'submitted' });
    expect(r.status).toBe(200);
    expect(r.body.sync).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('marketplace_sync_run_failed'));
    warn.mockRestore();
  });
  it('Retry sync: 200 with the result; out of sync is reported; null when it has no list yet', async () => {
    mockSync.mockResolvedValue({ pending: 1, failures: 3, outOfSync: true, written: 0 });
    const r = await request(app).post(`/api/board/marketplace/${OP}/sync`).set(as(ALI)).send({});
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ sync: { pending: 1, failures: 3, outOfSync: true, written: 0 } });
    mockSync.mockResolvedValue(null);
    expect((await request(app).post(`/api/board/marketplace/${OP}/sync`).set(as(ALI)).send({})).body).toEqual({ sync: null });
  });
  it('Retry sync: 404 unknown or malformed id, 400 with a body', async () => {
    mockGetOpp.mockResolvedValue(null);
    expect((await request(app).post(`/api/board/marketplace/${OP}/sync`).set(as(ALI)).send({})).status).toBe(404);
    expect((await request(app).post('/api/board/marketplace/not-a-uuid/sync').set(as(ALI)).send({})).status).toBe(404);
    mockGetOpp.mockResolvedValue({ id: OP });
    expect((await request(app).post(`/api/board/marketplace/${OP}/sync`).set(as(ALI)).send({ force: true })).status).toBe(400);
  });
  it('the work list carries the indicator on rows that have a list', async () => {
    mockWork.mockResolvedValue([{ ...card, bcSync: { pending: 1, failures: 3, outOfSync: true } }]);
    const r = await request(app).get('/api/board/marketplace/work').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.opportunities[0].bcSync).toEqual({ pending: 1, failures: 3, outOfSync: true });
  });
});

describe('MK3.3: GET /metrics', () => {
  it('200 with the measured numbers; nulls pass through (never 0)', async () => {
    const r = await request(app).get('/api/board/marketplace/metrics').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body).toEqual(METRICS);
  });
  it('400 with a query; 500 when the read fails, logged; a malformed result is a contract failure', async () => {
    expect((await request(app).get('/api/board/marketplace/metrics?x=1').set(as(ALI))).status).toBe(400);
    mockMetrics.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    expect((await request(app).get('/api/board/marketplace/metrics').set(as(ALI))).status).toBe(500);
    expect(errSpy.mock.calls.flat().join(' ')).toContain('board_marketplace_metrics_failed');
    errSpy.mockClear();
    mockMetrics.mockResolvedValue({ ...METRICS, stages: 'x' });
    const bad = await request(app).get('/api/board/marketplace/metrics').set(as(ALI));
    expect(bad.status).toBeGreaterThanOrEqual(500);
    expect(bad.body.stages).toBeUndefined();
  });
});

describe('MK3.2: POST /:id/ladder (Won and Retry ladder)', () => {
  const post = (body: object = {}) => request(app).post(`/api/board/marketplace/${OP}/ladder`).set(as(ALI)).send(body);
  it('200 written with the list URL; the person who pressed is passed through', async () => {
    const r = await post();
    expect(r.status).toBe(200);
    expect(r.body).toEqual(LADDERED);
    expect(mockLadder).toHaveBeenCalledWith(OP, 'ali@colaberry.com');
  });
  it('200 exists on a second press; 200 partial lists what is left', async () => {
    mockLadder.mockResolvedValue({ kind: 'exists', groups: 3, todos: 0, url: null });
    expect((await post()).body.kind).toBe('exists');
    mockLadder.mockResolvedValue({ kind: 'partial', pending: ['Finish the build ladder (press Retry ladder)'], url: null });
    const r = await post();
    expect(r.status).toBe(200);
    expect(r.body.pending).toEqual(['Finish the build ladder (press Retry ladder)']);
  });
  it.each([['not_found', 404, 'NotFound'], ['not_won', 409, 'NotWon'], ['no_list', 409, 'NoTicket'], ['no_scope', 409, 'NoScope'], ['model_failed', 502, 'UpstreamUnavailable']])(
    '%s -> %i %s with the message', async (kind, code, cls) => {
      mockLadder.mockResolvedValue({ kind, message: `fake ${kind}` });
      const r = await post();
      expect(r.status).toBe(code);
      expect(r.body).toEqual({ error: `fake ${kind}`, error_class: cls });
    });
  it('400 with a body (nothing written); 404 malformed id; 500 when it throws, logged', async () => {
    expect((await post({ force: true })).status).toBe(400);
    expect((await request(app).post('/api/board/marketplace/not-a-uuid/ladder').set(as(ALI)).send({})).status).toBe(404);
    expect(mockLadder).not.toHaveBeenCalled();
    mockLadder.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    expect((await post()).status).toBe(500);
  });
});

describe('POST /:id/ticket (MK2.3 Open)', () => {
  const URL = 'https://3.basecamp.com/3945211/buckets/49814305/todolists/9';
  it('201 on the first open with the list URL; 200 after; the person who pressed is passed through', async () => {
    const a = await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({});
    expect(a.status).toBe(201);
    expect(a.body).toEqual({ url: URL, opened: true, pending: [] });
    expect(mockEnsure).toHaveBeenCalledWith(OP, 'ali@colaberry.com');
    mockEnsure.mockResolvedValue({ kind: 'exists', url: URL, pending: [] });
    const b = await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({});
    expect(b.status).toBe(200);
    expect(b.body.url).toBe(URL);
  });
  it('partial open reports what is left; 404 unknown; 409 unscored; 502 Basecamp down', async () => {
    mockEnsure.mockResolvedValue({ kind: 'opened', url: URL, pending: ['Brief', 'Close to-do 1'] });
    expect((await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({})).body.pending).toEqual(['Brief', 'Close to-do 1']);
    mockEnsure.mockResolvedValue({ kind: 'not_found' });
    expect((await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({})).status).toBe(404);
    mockEnsure.mockResolvedValue({ kind: 'not_scored', message: 'Score it first' });
    expect((await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({})).status).toBe(409);
    mockEnsure.mockResolvedValue({ kind: 'failed', message: 'Basecamp did not open the list.' });
    const r = await request(app).post(`/api/board/marketplace/${OP}/ticket`).set(as(ALI)).send({});
    expect(r.status).toBe(502);
    expect(r.body.error_class).toBe('UpstreamUnavailable');
    expect((await request(app).post('/api/board/marketplace/nope/ticket').set(as(ALI)).send({})).status).toBe(404);
  });
});

describe('POST /:id/brief-post (MK2.3 Post Brief)', () => {
  it('posts a fresh copy as the person; 409 before it is opened; a board-supplied page is refused (job text never goes to Basecamp)', async () => {
    const ok = await request(app).post(`/api/board/marketplace/${OP}/brief-post`).set(as(ALI)).send({});
    expect(ok.body).toEqual({ outcome: 'posted' });
    expect(mockPostBrief).toHaveBeenCalledWith(OP, 'manual', 'ali@colaberry.com');
    mockPostBrief.mockResolvedValue('no_ticket');
    expect((await request(app).post(`/api/board/marketplace/${OP}/brief-post`).set(as(ALI)).send({})).status).toBe(409);
    mockPostBrief.mockClear();
    expect((await request(app).post(`/api/board/marketplace/${OP}/brief-post`).set(as(ALI)).send({ pageHtml: '<p>job text</p>' })).status).toBe(400);
    expect(mockPostBrief).not.toHaveBeenCalled();
  });
});

describe('POST /:id/draft (MK2.4 Draft)', () => {
  const url = `/api/board/marketplace/${OP}/draft`;
  it('returns the checked draft and its paste-ready text, as the person who pressed', async () => {
    const r = await request(app).post(url).set(as(ALI)).send({});
    expect(r.status).toBe(200);
    expect(r.body.version).toBe(1);
    expect(r.body.flags).toEqual([]);
    expect(r.body.text).toContain('Your team needs answers from its documents.');
    expect(r.body.text).toContain('[PRICE: Ali to set]');
    expect(mockDraft).toHaveBeenCalledWith(OP, 'ali@colaberry.com', {});
  });
  it('passes the override through; refuses any other body field (400)', async () => {
    await request(app).post(url).set(as(ALI)).send({ overrideAiRestriction: true });
    expect(mockDraft).toHaveBeenCalledWith(OP, 'ali@colaberry.com', { overrideAiRestriction: true });
    mockDraft.mockClear();
    expect((await request(app).post(url).set(as(ALI)).send({ submit: true })).status).toBe(400);
    expect((await request(app).post(url).set(as(ALI)).send({ overrideAiRestriction: 'yes' })).status).toBe(400);
    expect(mockDraft).not.toHaveBeenCalled();
  });
  it.each([
    ['not_open', 409, 'NotOpen'], ['content_purged', 409, 'ContentPurged'], ['ai_restricted', 409, 'AiRestricted'], ['model_failed', 502, 'UpstreamUnavailable'],
  ])('%s -> %i %s with the message', async (kind, status, cls) => {
    mockDraft.mockResolvedValue({ kind, message: `msg ${kind}` });
    const r = await request(app).post(url).set(as(ALI)).send({});
    expect(r.status).toBe(status);
    expect(r.body).toEqual({ error: `msg ${kind}`, error_class: cls });
  });
  it('404 unknown or malformed id', async () => {
    mockDraft.mockResolvedValue({ kind: 'not_found' });
    expect((await request(app).post(url).set(as(ALI)).send({})).status).toBe(404);
    expect((await request(app).post('/api/board/marketplace/nope/draft').set(as(ALI)).send({})).status).toBe(404);
  });
});
