jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
jest.mock('../../../services/admissionsOps/agentWorkspace/workspace', () => ({ buildWorkspace: (...a: unknown[]) => mockBuild(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsWorkspaceRoutes';

/** AO9.2 the Ask AURA workspace route through real Express routing (the builder mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const TAIWO = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'Taiwo@Colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'support', email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const URL_ = '/api/admin/admissions-ops/agent/workspace';
const STEPS = Array.from({ length: 10 }, (_, i) => ({ n: i + 1, label: `S${i + 1}`, state: 'not_checked', systems: [], note: null }));
const LEVELS = Array.from({ length: 5 }, (_, i) => ({ level: i + 1, name: `L${i + 1}`, what: 'w' }));
const GOOD = { library: [], trail: [], investigation: STEPS, today: [], levels: LEVELS, run_started: null };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO9.2 GET /agent/workspace', () => {
  it('builds for the signed-in person only (lower-cased), and returns the validated shape', async () => {
    mockBuild.mockResolvedValue(GOOD);
    const r = await request(app).get(URL_).set(as(TAIWO));
    expect([r.status, r.body.investigation.length, r.body.levels.length]).toEqual([200, 10, 5]);
    expect(mockBuild).toHaveBeenCalledWith('taiwo@colaberry.com', expect.any(Date));
  });
  it('needs the section and a token', async () => {
    expect((await request(app).get(URL_).set(as(NO_SECTION))).status).toBe(403);
    expect((await request(app).get(URL_)).status).toBe(401);
    expect(mockBuild).not.toHaveBeenCalled();
  });
  it('a failed read is a 500 with a plain message and is logged, never a half page', async () => {
    mockBuild.mockRejectedValue(new Error('db down'));
    const r = await request(app).get(URL_).set(as(TAIWO));
    expect([r.status, r.body]).toEqual([500, { error: 'The workspace did not load.' }]);
    expect(errSpy).toHaveBeenCalled();
  });
  it('outside production a shape the contract does not allow (nine steps) fails loud, never sent as if right', async () => {
    mockBuild.mockResolvedValue({ ...GOOD, investigation: STEPS.slice(0, 9) });
    const r = await request(app).get(URL_).set(as(TAIWO));
    expect(r.status).toBe(500);
  });
});
