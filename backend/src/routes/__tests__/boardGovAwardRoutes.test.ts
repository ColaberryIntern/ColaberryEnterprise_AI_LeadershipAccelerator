jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockAssigned = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govAssigned', () => ({ assignedGovProjects: (...a: unknown[]) => mockAssigned(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { setGovAwardDeps } from '../board/boardGovAwardRoutes';
import { decideMove, type ApprovalRecord, type ResultRecord } from '../../services/factory/govAward';
import type { GovAwardStore } from '../../services/factory/govAwardStore';
import type { DeliveryListOutcome } from '../../services/factory/govAwardDeliveryList';

/** GV3.4 routes: who records (assigned intern, Sharath, Ali), who approves (Ali only), the body rules, and the status reads. */
const app = express();
app.use(express.json());
app.use(router);
app.use((_req, res) => { res.status(418).json({ error: 'fell through' }); });

const P = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: true };
const ALI = { ...base, name: 'Ali Muwwakkil', email: 'ali@colaberry.com', isApprover: true, govTeam: true, govProjects: [P] };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true, govTeam: true, govProjects: [P] };
const SHARATH = { ...base, email: 'sharath@colaberry.com', isApprover: false, govTeam: true, govProjects: [] as string[] };
const MINE = { ...base, email: 'omolola@gmail.com', isApprover: false, govProjects: [P] };
const REVIEWER = { ...base, email: 'akiwam@gmail.com', isApprover: false, govProjects: [P] };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const url = (p = P) => `/api/board/gov/contracts/${p}/award`;

let result: ResultRecord | null, approval: ApprovalRecord | null, status: string, lists: number, failStore: boolean;
const store: GovAwardStore = {
  async project(p) { if (failStore) throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); return p === P ? { id: P, name: 'Herriman ERP', status } : null; },
  async result() { return result; },
  async insertResult({ result: r, reason, by }) {
    if (result) return { record: result, created: false };
    result = { id: 'r1', projectId: P, result: r, reason, recordedBy: by, recordedAt: '2026-12-08T15:40:00.000Z' };
    return { record: result, created: true };
  },
  async approval() { return approval; },
  async approve(p, by) {
    if (p !== P) return { kind: 'not_found' };
    if (result?.result !== 'won') return { kind: 'not_won', result: result?.result ?? null };
    if (approval) return { kind: 'approved', approval, created: false, statusTo: status };
    if (decideMove(status) === 'refuse') return { kind: 'refused', status };
    approval = { id: 'a1', projectId: P, approvedBy: by, approvedAt: '2026-12-09T16:00:00.000Z', statusFrom: status, listId: null, listUrl: null };
    status = 'building';
    return { kind: 'approved', approval, created: true, statusTo: 'building' };
  },
  async setList() { /* the deliveryList fake below sets it */ },
};
const deliveryList = jest.fn(async (): Promise<DeliveryListOutcome> => {
  if (!approval!.listId) { lists++; approval = { ...approval!, listId: '9000', listUrl: 'https://3.basecamp.com/3945211/buckets/1/todolists/9000' }; return { state: 'created', listId: '9000', listUrl: approval.listUrl!, comment: 'posted' }; }
  return { state: 'already', listId: '9000', listUrl: approval!.listUrl!, comment: 'already' };
});

let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); setBoardReady(true); delete process.env.GOV_DECIDERS; delete process.env.BOARD_GOV_LEAD_EMAIL;
  result = null; approval = null; status = 'discovery'; lists = 0; failStore = false;
  setGovAwardDeps(async () => ({ store, deliveryList }));
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockAssigned.mockImplementation(async (email: string, ids: string[]) => (email === 'omolola@gmail.com' ? ids.filter((i) => i === P) : []));
});
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('POST result', () => {
  it('the assigned intern records won (201); Won does not start delivery; the same again is 200 with the same record', async () => {
    const r = await request(app).post(url() + '/result').set(as(MINE)).send({ result: 'won' });
    expect(r.status).toBe(201); expect(r.body.next).toBe('ali_approves');
    expect(status).toBe('discovery'); expect(deliveryList).not.toHaveBeenCalled();
    const again = await request(app).post(url() + '/result').set(as(ALI)).send({ result: 'won' });
    expect(again.status).toBe(200); expect(again.body.result).toEqual(r.body.result);
  });
  it('Sharath records lost with a reason; a different result after that is 409', async () => {
    const r = await request(app).post(url() + '/result').set(as(SHARATH)).send({ result: 'lost', reason: 'Awarded to the incumbent' });
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ next: 'closed', ticket: 'close_todo' });
    const other = await request(app).post(url() + '/result').set(as(ALI)).send({ result: 'won' });
    expect(other.status).toBe(409); expect(other.body.error_class).toBe('ResultAlreadyRecorded');
  });
  it('lost or pass without a reason is 400; an unknown result or field is 400; nothing recorded', async () => {
    for (const body of [{ result: 'pass' }, { result: 'lost', reason: '  ' }, { result: 'nope' }, { result: 'won', amount: 1 }, {}]) {
      const r = await request(app).post(url() + '/result').set(as(ALI)).send(body);
      expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError');
    }
    expect(result).toBeNull();
  });
  it('Kes, a reviewer who is not assigned, and an intern on another contract are 403; no sign-in is 401', async () => {
    for (const who of [KES, REVIEWER]) {
      const r = await request(app).post(url() + '/result').set(as(who)).send({ result: 'won' });
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotAResultRecorder');
    }
    expect((await request(app).post(url(OTHER) + '/result').set(as(MINE)).send({ result: 'won' })).status).toBe(403);
    expect((await request(app).post(url() + '/result').send({ result: 'won' })).status).toBe(401);
    expect(result).toBeNull();
  });
  it('400 on a bad id; 404 for a project that is not a gov contract; 500 logged when the store fails', async () => {
    expect((await request(app).post('/api/board/gov/contracts/nope/award/result').set(as(ALI)).send({ result: 'won' })).status).toBe(400);
    expect((await request(app).post(url(OTHER) + '/result').set(as(ALI)).send({ result: 'won' })).status).toBe(404);
    failStore = true;
    expect((await request(app).post(url() + '/result').set(as(ALI)).send({ result: 'won' })).status).toBe(500);
    expect(errSpy.mock.calls.some((c) => /board_gov_award_result_failed.*SequelizeConnectionError/.test(String(c[0])))).toBe(true);
  });
});

describe('POST approve', () => {
  it('Ali approves a won contract: 201, building, one list; approving twice is 200 and still ONE list', async () => {
    result = { id: 'r1', projectId: P, result: 'won', reason: null, recordedBy: 'omolola@gmail.com', recordedAt: '2026-12-08T15:40:00.000Z' };
    const a = await request(app).post(url() + '/approve').set(as(ALI)).send({});
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ created: true, projectStatus: 'building', next: 'delivery_build', deliveryList: { state: 'created' } });
    expect(deliveryList).toHaveBeenCalledWith(expect.objectContaining({ projectId: P, title: 'Herriman ERP', approverDisplay: 'Ali Muwwakkil' }));
    const b = await request(app).post(url() + '/approve').set(as(ALI)).send({});
    expect(b.status).toBe(200); expect(b.body.created).toBe(false); expect(b.body.deliveryList.state).toBe('already');
    expect(lists).toBe(1);
  });
  it('wrong approver: Kes, Sharath and the assigned intern are 403 and nothing moves', async () => {
    result = { id: 'r1', projectId: P, result: 'won', reason: null, recordedBy: 'x', recordedAt: '2026-12-08T15:40:00.000Z' };
    for (const who of [KES, SHARATH, MINE]) {
      const r = await request(app).post(url() + '/approve').set(as(who)).send({});
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotAGovDecider');
    }
    expect(approval).toBeNull(); expect(status).toBe('discovery');
  });
  it('GOV_DECIDERS names who approves', async () => {
    process.env.GOV_DECIDERS = 'kes@colaberry.com';
    result = { id: 'r1', projectId: P, result: 'won', reason: null, recordedBy: 'x', recordedAt: '2026-12-08T15:40:00.000Z' };
    expect((await request(app).post(url() + '/approve').set(as(ALI)).send({})).status).toBe(403);
    expect((await request(app).post(url() + '/approve').set(as(KES)).send({})).status).toBe(201);
  });
  it('before a won result: 409 NotWon, delivery does not start', async () => {
    const r = await request(app).post(url() + '/approve').set(as(ALI)).send({});
    expect(r.status).toBe(409); expect(r.body.error_class).toBe('NotWon');
    expect(status).toBe('discovery'); expect(deliveryList).not.toHaveBeenCalled();
  });
  it('a project already in review: 409 StatusNotMovable', async () => {
    result = { id: 'r1', projectId: P, result: 'won', reason: null, recordedBy: 'x', recordedAt: '2026-12-08T15:40:00.000Z' };
    status = 'review';
    const r = await request(app).post(url() + '/approve').set(as(ALI)).send({});
    expect(r.status).toBe(409); expect(r.body.error_class).toBe('StatusNotMovable');
  });
  it('Basecamp failing is reported on a recorded approval (2xx, deliveryList failed)', async () => {
    result = { id: 'r1', projectId: P, result: 'won', reason: null, recordedBy: 'x', recordedAt: '2026-12-08T15:40:00.000Z' };
    deliveryList.mockResolvedValueOnce({ state: 'failed', errorClass: 'UpstreamUnavailable', message: 'Basecamp did not open the delivery list. The approval is recorded; press Approve award again to retry.' });
    const r = await request(app).post(url() + '/approve').set(as(ALI)).send({});
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ next: 'create_delivery_list', deliveryList: { state: 'failed', errorClass: 'UpstreamUnavailable' } });
  });
});

describe('GET status', () => {
  it('the assigned intern sees the status with canRecord and not canApprove; Ali sees canApprove', async () => {
    const r = await request(app).get(url()).set(as(MINE));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ projectId: P, title: 'Herriman ERP', next: 'record_result', canRecord: true, canApprove: false, result: null });
    expect((await request(app).get(url()).set(as(ALI))).body.canApprove).toBe(true);
  });
  it('the gov team (Kes) reads but may not record; a non-assigned reviewer is 403; bad id 400; unknown 404', async () => {
    const k = await request(app).get(url()).set(as(KES));
    expect(k.status).toBe(200); expect(k.body).toMatchObject({ canRecord: false, canApprove: false });
    expect((await request(app).get(url()).set(as(REVIEWER))).status).toBe(403);
    expect((await request(app).get('/api/board/gov/contracts/x/award').set(as(ALI))).status).toBe(400);
    expect((await request(app).get(url(OTHER)).set(as(ALI))).status).toBe(404);
  });
  it('batch: only the contracts this person may see; bad and duplicate ids skipped; empty is an empty list', async () => {
    const mine = await request(app).get(`/api/board/gov/awards?ids=${P},${OTHER},bad,${P}`).set(as(MINE));
    expect(mine.status).toBe(200); expect(mine.body.awards.map((a: any) => a.projectId)).toEqual([P]);
    const ali = await request(app).get(`/api/board/gov/awards?ids=${P},${OTHER}`).set(as(ALI));
    expect(ali.body.awards.map((a: any) => a.projectId)).toEqual([P]); // OTHER is not a gov project: skipped, not an error
    expect((await request(app).get('/api/board/gov/awards').set(as(ALI))).body).toEqual({ awards: [] });
    expect((await request(app).get(`/api/board/gov/awards?ids=${P}`).set(as(REVIEWER))).body).toEqual({ awards: [] });
  });
});
