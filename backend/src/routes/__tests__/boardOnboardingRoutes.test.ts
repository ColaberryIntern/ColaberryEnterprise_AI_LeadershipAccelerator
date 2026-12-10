jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn(), mockLoad = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardStaffOnboarding', () => ({ loadStaffOnboarding: (...a: unknown[]) => mockLoad(...a) }));

import express from 'express';
import request from 'supertest';
import router, { setBoardReady } from '../boardRoutes';

/** GET /api/board/onboarding (2026-12-03): the staff onboarding card, through the real board router and its sign-in gate. */
const app = express();
app.use(express.json());
app.use(router);

const base = { name: 'x', known: true, sections: [], agentDomains: [] as string[], govMember: false, govProjects: [] as string[] };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true };
const SAI = { ...base, email: 'saitejesh@colaberry.com', isApprover: false, sections: ['dashboard', 'gov_contracts'] };
const as = (who: { email: string }) => { mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); return { Authorization: 'Bearer b.t.x' }; };
const OUT = { people: [{ name: 'Sohail Syed', email: 'sohail@colaberry.com', role: 'marketing', stage: 'not_signed_in', lastSeenAt: null, version: null, edition: null, upToDate: null },
  { name: 'Kesetebirhan Delele', email: 'kes@colaberry.com', role: 'admin', stage: 'live_this_week', lastSeenAt: '2026-12-03T17:00:00.000Z', version: '1.70.4', edition: 'staff', upToDate: false }],
  counts: { not_signed_in: 1, signed_in: 0, live_this_week: 1 }, latest: '1.73.2' };

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/onboarding', () => {
  it('an approver gets the roster with stages, read without the approver themself', async () => {
    mockLoad.mockResolvedValue(OUT);
    const r = await request(app).get('/api/board/onboarding').set(as(ALI));
    expect(r.status).toBe(200); expect(r.body).toEqual(OUT);
    // 1.73.2: compared with the published staff build (the committed manifest), never a version the caller sent.
    expect(mockLoad).toHaveBeenCalledWith('ali@colaberry.com', undefined, undefined, expect.stringMatching(/^\d+\.\d+\.\d+$/));
    // Read-only: asking twice gives the same answer.
    expect((await request(app).get('/api/board/onboarding').set(as(ALI))).body).toEqual(OUT);
  });
  it('staff who are not approvers get 403 and nothing is read (it carries staff emails); no sign-in is 401', async () => {
    expect((await request(app).get('/api/board/onboarding').set(as(SAI))).status).toBe(403);
    expect((await request(app).get('/api/board/onboarding')).status).toBe(401);
    expect(mockLoad).not.toHaveBeenCalled();
  });
  it('a database error is 500 with nothing leaked', async () => {
    mockLoad.mockRejectedValue(new Error('db password=hunter2'));
    const r = await request(app).get('/api/board/onboarding').set(as(ALI));
    expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('hunter2');
  });
});
