jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockSection = jest.fn(), mockPackage = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/factory/govSharathSection', () => ({ ...jest.requireActual('../../services/factory/govSharathSection'), buildGovSection: (...a: unknown[]) => mockSection(...a) }));
jest.mock('../../services/factory/govSharathSectionData', () => ({ sectionDeps: (v: unknown) => ({ viewer: v }) }));
jest.mock('../../services/board/govPackageBriefLoad', () => ({ ...jest.requireActual('../../services/board/govPackageBriefLoad'),
  loadPackageBrief: (...a: unknown[]) => mockPackage(...a), defaultPackageDeps: () => ({ fake: true }) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';
import { unavailablePage } from '../../services/board/govPackageBrief';

/**
 * GP5 (CC-20261205-sch1): GET /api/board/gov/needs-summary (the gov lead + approvers), GET /api/board/gov/:projectId/brief?view=package
 * (the Package Brief; unavailable record = 200 readable page) and the removed GET /api/board/gov/brief?kind= (404).
 */
const app = express(); app.use(express.json()); app.use(router);
const base = { name: 'x', known: true, sections: [] as string[], govMember: false, govProjects: [] as string[], agentDomains: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, govTeam: true, sections: ['gov_contracts'] };
const SHARATH = { ...base, email: 'sharath@colaberry.com', isApprover: false, govTeam: true, sections: ['gov_contracts'] };
const RAM = { ...base, email: 'ram@colaberry.com', isApprover: false, govTeam: true };
const P = '11111111-1111-4111-8111-111111111111';
const INTERN = { ...base, email: 'ama@colaberry.com', isApprover: false, govTeam: false, govMember: true, govProjects: [P] };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const NEED = { projectId: P, contract: 'County LMS', key: 'k', ask: 'Upload the W-9', why: '', kind: 'fact', format: 'text', blocking: 'fatal',
  options: [], recordFields: [], example: null, waitingSince: '2026-12-05T00:00:00.000Z', waitingSinceCt: null, daysWaiting: 3 };
const SECTION = { generatedAt: 'x', generatedAtCt: 'Dec 8, 9:00 AM CT', week: { from: 'a', to: 'b' }, needs: [NEED], packages: [], filings: [], results: [], problems: [], unreadable: [] as string[] };

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); delete process.env.BOARD_GOV_LEAD_EMAIL; setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/gov/needs-summary', () => {
  const url = '/api/board/gov/needs-summary';
  it('401 without a board sign-in; nothing read', async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect(mockSection).not.toHaveBeenCalled();
  });
  it('403 for an intern and for a gov-team member who is neither the lead nor an approver; nothing read', async () => {
    for (const who of [INTERN, RAM]) {
      const r = await request(app).get(url).set(as(who));
      expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotGovLead');
    }
    expect(mockSection).not.toHaveBeenCalled();
  });
  it('the gov lead (default Sharath) reads the page: grouped needs, html + text, counts', async () => {
    mockSection.mockResolvedValue(SECTION);
    const r = await request(app).get(url).set(as(SHARATH));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ contracts: 1, needs: 1 });
    expect(r.body.html).toContain('County LMS');
    expect(r.body.text).toContain('- [BLOCKING] Upload the W-9 (waiting 3 days)');
    expect(r.body.html).not.toMatch(/<script|\son[a-z]+=/i);
  });
  it('an approver who does not hold gov_contracts still reads the broad list (the section is asked as gov_contracts)', async () => {
    mockSection.mockResolvedValue({ ...SECTION, needs: [] });
    const KES = { ...base, email: 'kes@colaberry.com', isApprover: true, govTeam: true };
    const r = await request(app).get(url).set(as(KES));
    expect(r.status).toBe(200);
    expect(r.body.text).toContain('Nothing is waiting on anyone.');
    expect(mockSection.mock.calls[0][0].viewer.sections).toContain('gov_contracts');
  });
  it('GP5b: a contract whose needs could not be read is named, in the page and the text (never silently dropped)', async () => {
    mockSection.mockResolvedValue({ ...SECTION, problems: ['The needs for "State Data Portal" could not be read just now.'], unreadable: ['State Data Portal'] });
    const r = await request(app).get(url).set(as(SHARATH));
    expect(r.status).toBe(200);
    expect(r.body.text).toContain('Could not be read: State Data Portal');
    expect(r.body.html).toContain('Could not be read:</b> State Data Portal');
    expect(r.body.text).toContain('- [BLOCKING] Upload the W-9');
  });
  it('BOARD_GOV_LEAD_EMAIL moves the lead: Sharath is then refused', async () => {
    process.env.BOARD_GOV_LEAD_EMAIL = 'lead@colaberry.com';
    expect((await request(app).get(url).set(as(SHARATH))).status).toBe(403);
  });
  it('503 when the gov workspace is not configured; 500 (logged) when the section read fails', async () => {
    mockSection.mockResolvedValueOnce(null);
    expect((await request(app).get(url).set(as(ALI))).status).toBe(503);
    mockSection.mockRejectedValueOnce(new Error('db'));
    expect((await request(app).get(url).set(as(ALI))).status).toBe(500);
  });
});

describe('GET /api/board/gov/:projectId/brief?view=package', () => {
  const url = `/api/board/gov/${P}/brief?view=package`;
  it('401 without a sign-in', async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect(mockPackage).not.toHaveBeenCalled();
  });
  it('the gov team reads the Package Brief page', async () => {
    mockPackage.mockResolvedValue({ status: 'ok', render: { title: 'County LMS', html: '<!doctype html><p>1 of 3 ready</p>', headline: 'h' } });
    const r = await request(app).get(url).set(as(RAM));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok', title: 'County LMS', html: '<!doctype html><p>1 of 3 ready</p>' });
    expect(mockPackage.mock.calls[0][0]).toBe(P);
  });
  it('the record unavailable → 200 with the readable page, not a 500', async () => {
    mockPackage.mockResolvedValue({ status: 'unavailable', render: unavailablePage('x') });
    const r = await request(app).get(url).set(as(ALI));
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('unavailable');
    expect(r.body.html).toContain('This contract’s record could not be read just now');
  });
  it('GP5b: a retired contract → 404 "This contract is retired." (no page)', async () => {
    mockPackage.mockResolvedValue({ status: 'retired' });
    const r = await request(app).get(url).set(as(ALI));
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'This contract is retired.', error_class: 'Retired' });
  });
  it('404 when no qualification names the project', async () => {
    mockPackage.mockResolvedValue({ status: 'not_found' });
    expect((await request(app).get(url).set(as(ALI))).status).toBe(404);
  });
});

describe('the removed GV3.1 route', () => {
  it('GET /api/board/gov/brief?kind=... answers 404 for every kind', async () => {
    for (const kind of ['intern', 'sharath', 'ali', `contract&projectId=${P}`]) {
      expect((await request(app).get(`/api/board/gov/brief?kind=${kind}`).set(as(ALI))).status).toBe(404);
    }
  });
});
