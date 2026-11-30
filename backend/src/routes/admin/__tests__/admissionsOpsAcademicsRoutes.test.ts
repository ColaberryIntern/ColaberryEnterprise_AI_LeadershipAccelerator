jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
jest.mock('../../../services/admissionsOps/academics/academicsOverview', () => ({ buildAcademics: (...a: unknown[]) => mockBuild(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsAcademicsRoutes';

/** AO6.2 GET /academics through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-12-02T16:00:00.000Z';
const PAYLOAD = { generated_at: AT, source: 'app_colaberry', pulled_at: AT, cohorts: [], nudges: [], status_mix: [],
  membership: { members: 0, anniversaries_this_month: 0, next_30_days: [], note: 'n' }, completion: { finished_all_cards: 0, certificates_issued: null }, not_read: [] };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO6.2 GET /academics', () => {
  it('200 validated for a holder of the section; 403 without it; 500 leaks nothing', async () => {
    mockBuild.mockResolvedValue(PAYLOAD);
    expect((await request(app).get('/api/admin/admissions-ops/academics').set(as(OWNER))).status).toBe(200);
    expect((await request(app).get('/api/admin/admissions-ops/academics').set(as(NO_SECTION))).status).toBe(403);
    mockBuild.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get('/api/admin/admissions-ops/academics').set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});
