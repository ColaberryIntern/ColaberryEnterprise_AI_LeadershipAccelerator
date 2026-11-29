jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockResolve = jest.fn();
const mockQueue = jest.fn();
const mockDecide = jest.fn();
jest.mock('../../../services/admissionsOps/identity/identityService', () => ({
  resolveIdentity: (...a: unknown[]) => mockResolve(...a),
  reviewQueue: (...a: unknown[]) => mockQueue(...a),
  decideLink: (...a: unknown[]) => mockDecide(...a),
}));
jest.mock('../../../services/admissionsOps/intentService', () => ({ handleIntent: jest.fn(), decideApproval: jest.fn(), countOpenApprovals: jest.fn() }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsIdentityRoutes';

/** AO3.3 identity routes through real Express routing (service mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', sub: 'u', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const ENT = '11111111-1111-4111-8111-111111111111';
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO3.3 identity routes', () => {
  it('resolve: 200 with the per-system outcome; 404 unknown student; 400 malformed id', async () => {
    mockResolve.mockResolvedValue({ enterprise_ref: ENT, found: true, systems: [{ system: 'ghl', outcome: 'link', detail: null }] });
    expect((await request(app).post(`/api/admin/admissions-ops/identity/resolve/${ENT}`).set(as(OWNER))).status).toBe(200);
    mockResolve.mockResolvedValue({ enterprise_ref: ENT, found: false, systems: [] });
    expect((await request(app).post(`/api/admin/admissions-ops/identity/resolve/${ENT}`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).post('/api/admin/admissions-ops/identity/resolve/not-a-uuid').set(as(OWNER))).status).toBe(400);
  });

  it('the agent cannot resolve or decide links (403), and the service is not called', async () => {
    const agent = { ...as(OWNER), 'X-Ops-Actor': 'agent' };
    expect((await request(app).post(`/api/admin/admissions-ops/identity/resolve/${ENT}`).set(agent)).status).toBe(403);
    expect((await request(app).post(`/api/admin/admissions-ops/identity/${ENT}/decide`).set(agent).send({ decision: 'confirm' })).status).toBe(403);
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockDecide).not.toHaveBeenCalled();
  });

  it('decide: 200 for a person, 400 for a bad decision, 404 unknown', async () => {
    mockDecide.mockResolvedValue({ status: 'decided', id: ENT, result: 'linked', already: false });
    expect((await request(app).post(`/api/admin/admissions-ops/identity/${ENT}/decide`).set(as(OWNER)).send({ decision: 'confirm' })).status).toBe(200);
    expect(mockDecide.mock.calls[0][2]).toBe('owner@example.test');
    expect((await request(app).post(`/api/admin/admissions-ops/identity/${ENT}/decide`).set(as(OWNER)).send({ decision: 'merge' })).status).toBe(400);
    mockDecide.mockResolvedValue({ status: 'not_found' });
    expect((await request(app).post(`/api/admin/admissions-ops/identity/${ENT}/decide`).set(as(OWNER)).send({ decision: 'reject' })).status).toBe(404);
  });

  it('review queue for a holder; 403 without the section', async () => {
    mockQueue.mockResolvedValue([]);
    expect((await request(app).get('/api/admin/admissions-ops/identity/review').set(as(OWNER))).body).toEqual({ items: [] });
    expect((await request(app).get('/api/admin/admissions-ops/identity/review').set(as(NO_SECTION))).status).toBe(403);
  });

  it('a failure while matching is a 500 that says nothing was linked', async () => {
    mockResolve.mockRejectedValue(new Error('db down'));
    const r = await request(app).post(`/api/admin/admissions-ops/identity/resolve/${ENT}`).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/Nothing was linked/);
  });
});
