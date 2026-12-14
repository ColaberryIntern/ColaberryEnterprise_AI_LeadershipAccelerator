jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockLoadQueue = jest.fn(), mockAssigned = jest.fn(), mockNeedRows = jest.fn(), mockRetired = jest.fn(), mockProgressRows = jest.fn();
jest.mock('../../services/board/govRetired', () => ({ ...jest.requireActual('../../services/board/govRetired'), sqlRetiredIds: (...a: unknown[]) => mockRetired(...a) })); // GP5
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardQueue', () => ({ ...jest.requireActual('../../services/board/boardQueue'), loadQueue: (...a: unknown[]) => mockLoadQueue(...a) }));
jest.mock('../../services/board/govNeedCounts', () => ({ ...jest.requireActual('../../services/board/govNeedCounts'), sqlNeedRows: (...a: unknown[]) => mockNeedRows(...a) }));
jest.mock('../../services/board/govProgressCards', () => ({ ...jest.requireActual('../../services/board/govProgressCards'), sqlProgressRows: (...a: unknown[]) => mockProgressRows(...a) })); // GP4 attempt 2
jest.mock('../../services/board/govBcFeed', () => ({ govBcFeed: () => ({ peekActivityAt: () => null }) })); // no Basecamp in a route test
jest.mock('../../services/board/govAssigned', () => ({ ...jest.requireActual('../../services/board/govAssigned'), assignedGovProjects: (...a: unknown[]) => mockAssigned(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { markAssigned } from '../../services/board/govAssigned';

/**
 * GP1 (CC-20261205-sch1): each gov card on GET /api/board/queue says whether the viewer is assigned to it. Assigned → Work
 * (as before); not assigned (a reviewer-only contract) → the Enterprise tab's "Active projects". A failed read keeps every
 * contract on Work, so none vanishes.
 */
const app = express(); app.use(express.json()); app.use(router);
const base = { name: 'x', known: true, sections: ['gov_contracts'], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, govTeam: true };
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const card = (projectId: string, title: string) => ({ projectId, title, agency: null, stage: 'in_build', closeDate: null, daysLeft: null, priority: false,
  interns: ['Om'], ticketUrl: null, deciding: false, bidId: null });
const queue = (gov: unknown[]) => ({ items: [], staleCount: 0, replies: [], all: [], gov, vetted: [], elsewhere: [] });
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); mockRetired.mockResolvedValue([]); mockNeedRows.mockResolvedValue({ gaps: [], versions: [], resolved: [] }); mockProgressRows.mockResolvedValue([]); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());
const lines = () => errSpy.mock.calls.map((c) => { try { return JSON.parse(String(c[0])); } catch { return null; } }).filter(Boolean);

describe('GET /api/board/queue: assignedToMe (GP1)', () => {
  it('401 without a board sign-in; nothing read', async () => {
    expect((await request(app).get('/api/board/queue')).status).toBe(401);
    expect(mockLoadQueue).not.toHaveBeenCalled(); expect(mockAssigned).not.toHaveBeenCalled();
  });
  it('assigned (a working role) → true; reviewer-only → false; ONE read for the whole list, by the viewer\'s email', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockResolvedValue([A]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => [g.title, g.assignedToMe])).toEqual([['Contract A', true], ['Contract B', false]]);
    expect(mockAssigned).toHaveBeenCalledTimes(1); expect(mockAssigned).toHaveBeenCalledWith('ali@colaberry.com', [A, B]);
    expect(lines().filter((l) => l.event === 'board_queue')).toEqual([]); // the response schema accepted assignedToMe
  });
  it('a database error → every card assigned (stays on Work) and ONE warn line', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => g.assignedToMe)).toEqual([true, true]);
    const warns = lines().filter((l) => l.event === 'gov_assigned_read_failed');
    expect(warns).toHaveLength(1); expect(warns[0]).toMatchObject({ level: 'warn', error_class: 'SequelizeConnectionError' });
  });
  it('an empty list makes no assignment read', async () => {
    mockLoadQueue.mockResolvedValue(queue([]));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200); expect(r.body.gov).toEqual([]); expect(mockAssigned).not.toHaveBeenCalled();
  });
});

describe('markAssigned (pure over its reader)', () => {
  it('keeps every field and adds assignedToMe; the two sets never overlap', async () => {
    const out = await markAssigned([card(A, 'A'), card(B, 'B')], 'x@colaberry.com', async () => [B]);
    expect(out.map((c) => c.assignedToMe)).toEqual([false, true]);
    expect(out[0]).toEqual({ ...card(A, 'A'), assignedToMe: false });
    const work = out.filter((c) => c.assignedToMe).map((c) => c.projectId), active = out.filter((c) => !c.assignedToMe).map((c) => c.projectId);
    expect(work.filter((id) => active.includes(id))).toEqual([]);
  });
  it('a reader answer naming a project not in the list adds nothing', async () => {
    expect((await markAssigned([card(A, 'A')], 'x', async () => ['zzz'])).map((c) => c.assignedToMe)).toEqual([false]);
  });
  it('no warn given: a read error still marks every card assigned', async () => {
    expect((await markAssigned([card(A, 'A')], 'x', async () => { throw new Error('x'); })).map((c) => c.assignedToMe)).toEqual([true]);
  });
});

describe('GET /api/board/queue: need counts on every gov card (GP1b)', () => {
  const need = (key: string, blocking: 'fatal' | 'score') => ({ kind: 'fact', key, ask: key, why: '', usedIn: [{ docKey: 'd' }], format: 'text', blocking });
  const ROWS = { gaps: [{ pid: A, need: need('a', 'fatal'), suggestions: [] }, { pid: A, need: need('b', 'score'), suggestions: [] }, { pid: B, need: need('c', 'score'), suggestions: [] }], versions: [], resolved: [] };
  it('open + blocking per card from ONE batched read of every card project', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockResolvedValue([A]); mockNeedRows.mockResolvedValue(ROWS);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => [g.title, g.openNeeds, g.blockingNeeds])).toEqual([['Contract A', 2, 1], ['Contract B', 1, 0]]);
    expect(mockNeedRows).toHaveBeenCalledTimes(1); expect(mockNeedRows).toHaveBeenCalledWith([A, B]);
    expect(lines().filter((l) => /board_queue/.test(l.event))).toEqual([]); // the schema accepted the counts
  });
  it('a failed read: counts unset, the cards as before, ONE warn line', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockResolvedValue([A]); mockNeedRows.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => ['openNeeds' in g, 'blockingNeeds' in g, g.assignedToMe])).toEqual([[false, false, true], [false, false, false]]);
    const warns = lines().filter((l) => l.event === 'gov_need_counts_failed');
    expect(warns).toHaveLength(1); expect(warns[0]).toMatchObject({ level: 'warn', error_class: 'SequelizeConnectionError' });
  });
  it('zero needs → 0 and 0; two polls give the same counts', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A')])); mockAssigned.mockResolvedValue([]);
    const one = await request(app).get('/api/board/queue').set(as(ALI));
    const two = await request(app).get('/api/board/queue').set(as(ALI));
    expect(one.body.gov[0]).toMatchObject({ openNeeds: 0, blockingNeeds: 0 }); expect(two.body.gov).toEqual(one.body.gov);
  });
  it('GP5: a retired contract is absent from both Work (assigned) and Active projects (not assigned); ONE retired read', async () => {
    const C = '33333333-3333-4333-8333-333333333333';
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Online Learning Management System'), card(B, 'Mine'), card(C, 'Theirs')]));
    mockAssigned.mockResolvedValue([A, B]); mockRetired.mockResolvedValue([A]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.body.gov.map((c: { title: string; assignedToMe: boolean }) => [c.title, c.assignedToMe])).toEqual([['Mine', true], ['Theirs', false]]);
    expect(mockRetired).toHaveBeenCalledTimes(1);
    expect(mockRetired).toHaveBeenCalledWith([A, B, C]);
    expect(mockNeedRows.mock.calls[0][0]).not.toContain(A);
  });
  it('GP5: own head bid with a sibling entity no_bid (the reader returns nothing) → visible; a failed read hides nothing + one warn', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Sibling passed'), card(B, 'Other')])); mockAssigned.mockResolvedValue([]);
    expect((await request(app).get('/api/board/queue').set(as(ALI))).body.gov).toHaveLength(2);
    mockRetired.mockRejectedValueOnce(new Error('db'));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.body.gov).toHaveLength(2);
    expect(lines().filter((l) => l.event === 'gov_retired_read_failed')).toHaveLength(1);
  });
  it('an empty queue makes no needs read', async () => {
    mockLoadQueue.mockResolvedValue(queue([]));
    await request(app).get('/api/board/queue').set(as(ALI));
    expect(mockNeedRows).not.toHaveBeenCalled();
  });
});

describe('GET /api/board/queue: progress flags on every gov card, unopened (GP4 attempt 2)', () => {
  const row = (projectId: string, o: object = {}) => ({ projectId, lastActivityAt: null, failures: 0, working: true, ...o });
  it('the flags per card from ONE batched read of every card project; the schema accepts them', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockResolvedValue([A]);
    mockProgressRows.mockResolvedValue([row(A, { failures: 3 }), row(B, { lastActivityAt: '2026-01-02T20:00:00.000Z' })]);
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => [g.title, g.progress])).toEqual([
      ['Contract A', { noUpdateSince: null, updatesPaused: true }],
      ['Contract B', { noUpdateSince: '2026-01-02T20:00:00.000Z', updatesPaused: false }]]);
    expect(mockProgressRows).toHaveBeenCalledTimes(1); expect(mockProgressRows).toHaveBeenCalledWith([A, B]);
    expect(lines().filter((l) => /board_queue/.test(l.event))).toEqual([]);
  });
  it('a failed read: no progress on any card, the cards as before (counts kept), ONE warn line', async () => {
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A'), card(B, 'Contract B')]));
    mockAssigned.mockResolvedValue([A]); mockProgressRows.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app).get('/api/board/queue').set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.gov.map((g: any) => ['progress' in g, g.openNeeds])).toEqual([[false, 0], [false, 0]]);
    const warns = lines().filter((l) => l.event === 'gov_progress_flags_failed');
    expect(warns).toHaveLength(1); expect(warns[0]).toMatchObject({ level: 'warn', error_class: 'SequelizeConnectionError' });
  });
  it('an empty queue makes no progress read; two polls give the same flags', async () => {
    mockLoadQueue.mockResolvedValue(queue([]));
    await request(app).get('/api/board/queue').set(as(ALI));
    expect(mockProgressRows).not.toHaveBeenCalled();
    mockLoadQueue.mockResolvedValue(queue([card(A, 'Contract A')])); mockAssigned.mockResolvedValue([]); mockProgressRows.mockResolvedValue([row(A, { failures: 4 })]);
    const one = (await request(app).get('/api/board/queue').set(as(ALI))).body.gov, two = (await request(app).get('/api/board/queue').set(as(ALI))).body.gov;
    expect(two).toEqual(one); expect(one[0].progress).toEqual({ noUpdateSince: null, updatesPaused: true });
  });
});
