jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockLoad = jest.fn(), mockFeed = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/govProjectRecord', () => ({ ...jest.requireActual('../../services/board/govProjectRecord'), loadGovProjectRecord: (...a: unknown[]) => mockLoad(...a) }));
jest.mock('../../services/board/govProjectRecordSql', () => ({ sqlRecordSource: () => ({ fake: true }) }));
jest.mock('../../services/board/govBcFeed', () => ({ ...jest.requireActual('../../services/board/govBcFeed'), govBcFeed: () => ({ feed: (...a: unknown[]) => mockFeed(...a) }) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { assembleRecord } from '../../services/board/govProjectRecord';

/**
 * GP2 (CC-20261205-sch1): GET /api/board/gov/:projectId/project, the gov team's full record for one contract.
 */
const app = express(); app.use(express.json()); app.use(router);
const base = { name: 'x', known: true, sections: ['gov_contracts'], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, govTeam: true };
const RAM = { ...base, email: 'ram@colaberry.com', isApprover: false, govTeam: true };
const P = '11111111-1111-4111-8111-111111111111';
const INTERN = { ...base, email: 'ama@colaberry.com', isApprover: false, govTeam: false, govMember: true, govProjects: [P] };
const STUDENT = { ...base, email: 'stu@gmail.com', sections: [], isApprover: false, govTeam: false };
const as = (who: object) => { mockVerifyBoard.mockResolvedValue({ email: (who as any).email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const record = (includePricing: boolean) => assembleRecord(P, {
  qualification: { key: 'gws:1', title: 'City IT', decision: 'pursue', requirements: { established: [{ id: 'R1', text: 'SSO' }], estimatedValue: 9 }, snapshot: null },
  bundles: [{ filename: 'rfp.zip', byte_size: 10, mime: 'application/zip' }], extraction: { candidates: [] },
  documents: [{ doc_key: 'technical', title: 'Technical', status: 'drafted', admin_only: false, version: 1, version_at: '2026-12-07T00:00:00Z', passes: true, page_count: 3, gate_status: null, gate_at: null }],
  gaps: [{ doc_key: 'technical', section_key: 's', question: 'Q?', resolution: 'open', answer: null, resolved_at: null }],
  members: [{ name: 'Ama', email: 'ama@colaberry.com', role: 'builder' }], submission: null,
}, { items: [{ kind: 'comment', id: '1', at: '2026-12-07T00:00:00.000Z', who: 'Ama', text: '<img src=x onerror=alert(1)>' }], stale: true, staleSince: '2026-12-07T00:00:00.000Z' },
{ includePricing });

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());
const url = `/api/board/gov/${P}/project`;

describe('GET /api/board/gov/:projectId/project (GP2)', () => {
  it('401 without a board sign-in; nothing read', async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect(mockLoad).not.toHaveBeenCalled();
  });
  it('403 for an intern member of the contract and for a student; nothing read', async () => {
    for (const who of [INTERN, STUDENT]) {
      const r = await request(app).get(url).set(as(who));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotOnGovTeam');
    }
    expect(mockLoad).not.toHaveBeenCalled();
  });
  it('400 for an id that is not a uuid; nothing read', async () => {
    const r = await request(app).get('/api/board/gov/not-a-uuid/project').set(as(ALI));
    expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError'); expect(mockLoad).not.toHaveBeenCalled();
  });
  it('404 when no gov qualification names the project', async () => {
    mockLoad.mockResolvedValue(null);
    const r = await request(app).get(url).set(as(ALI));
    expect(r.status).toBe(404); expect(r.body.error_class).toBe('NotFound');
  });
  it('200 schema-valid for an approver; the viewer and the shared feed go to the loader', async () => {
    mockLoad.mockImplementation(async (_id: string, who: { isApprover: boolean }, _src: unknown, feed: (p: string) => unknown) => { await feed(P); return record(who.isApprover); });
    mockFeed.mockResolvedValue({ items: [] });
    const r = await request(app).get(url).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ projectId: P, title: 'City IT', includesPricing: true, bundle: { files: [{ name: 'rfp.zip', size: 10, kind: 'zip' }] } });
    expect(r.body.requirements.estimatedValue).toBe(9);
    expect(mockLoad.mock.calls[0][0]).toBe(P); expect(mockLoad.mock.calls[0][1]).toEqual({ isApprover: true });
    expect(mockFeed).toHaveBeenCalledWith(P);
    expect(errSpy).not.toHaveBeenCalled();
  });
  it('a gov-team member who is not an approver: 200 without pricing', async () => {
    mockLoad.mockImplementation(async (_id: string, who: { isApprover: boolean }) => record(who.isApprover));
    const r = await request(app).get(url).set(as(RAM));
    expect(r.status).toBe(200); expect(r.body.includesPricing).toBe(false);
    expect(r.body.requirements).toEqual({ established: [{ id: 'R1', text: 'SSO' }] });
    expect(r.body.basecamp).toMatchObject({ stale: true, items: [{ text: '<img src=x onerror=alert(1)>' }] });
  });
  it('a read error → 500, logged with its class', async () => {
    mockLoad.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app).get(url).set(as(ALI));
    expect(r.status).toBe(500);
    const line = JSON.parse(String(errSpy.mock.calls.find((c) => String(c[0]).includes('board_gov_project_failed'))![0]));
    expect(line).toMatchObject({ level: 'error', error_class: 'SequelizeConnectionError' });
  });
  it('a body off the declared shape fails loud outside production', async () => {
    mockLoad.mockResolvedValue({ ...record(true), stored_name: '/var/uploads/x.zip' });
    expect((await request(app).get(url).set(as(ALI))).status).toBe(500);
  });
});

describe('GP2b: View as narrows pricing to the viewed role', () => {
  const pricingOf = async (q: string) => {
    mockLoad.mockImplementation(async (_id: string, who: { isApprover: boolean }) => record(who.isApprover));
    const r = await request(app).get(url + q).set(as(ALI));
    expect(r.status).toBe(200);
    return [mockLoad.mock.calls.at(-1)![1].isApprover, r.body.includesPricing, 'estimatedValue' in r.body.requirements];
  };
  it('an approver previewing another role sees what that role sees: no pricing', async () => {
    for (const q of ['?as=gov_lead', '?as=intern', '?as=', '?as=a&as=b']) expect([q, ...(await pricingOf(q))]).toEqual([q, false, false, false]);
  });
  it('no ?as, or ?as=owner (his own tab): pricing as before', async () => {
    expect(await pricingOf('')).toEqual([true, true, true]);
    expect(await pricingOf('?as=owner')).toEqual([true, true, true]);
  });
  it('View as never widens: a non-approver with ?as=owner still gets no pricing', async () => {
    mockLoad.mockImplementation(async (_id: string, who: { isApprover: boolean }) => record(who.isApprover));
    const r = await request(app).get(url + '?as=owner').set(as(RAM));
    expect(r.body.includesPricing).toBe(false);
  });
});
