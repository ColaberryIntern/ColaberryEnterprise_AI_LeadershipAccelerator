jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockRead = jest.fn();
const mockCheck = jest.fn();
jest.mock('../../../services/admissionsOps/sources/freshnessService', () => ({ readSystems: (...a: unknown[]) => mockRead(...a), checkNow: (...a: unknown[]) => mockCheck(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsSystemsRoutes';
import { toFreshness } from '../../../services/admissionsOps/sources/freshness';
import { FIXTURE_ADAPTERS } from '../../../services/admissionsOps/sources/fixtureAdapters';

/** AO3.4 connected-systems routes through real Express routing (service mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner' };
const as = (who: Record<string, unknown> | null) => { if (who) verify.mockReturnValue(who); else verify.mockImplementation(() => { throw new Error('no'); }); return who ? { Authorization: 'Bearer t' } : {}; };
const EIGHT = FIXTURE_ADAPTERS.map((a) => toFreshness(a, null, new Date()));
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO3.4 systems routes', () => {
  it('GET /systems: the eight systems, validated', async () => {
    mockRead.mockResolvedValue(EIGHT);
    const r = await request(app).get('/api/admin/admissions-ops/systems').set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body.systems).toHaveLength(8);
    expect(r.body.systems[0]).toMatchObject({ id: 'ghl', status: 'not_connected' });
  });
  it('POST /systems/check runs the check and returns the fresh state', async () => {
    mockCheck.mockResolvedValue(EIGHT);
    expect((await request(app).post('/api/admin/admissions-ops/systems/check').set(as(OWNER))).status).toBe(200);
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });
  it('403 without the section, 401 without a token; the service is not called', async () => {
    expect((await request(app).get('/api/admin/admissions-ops/systems').set(as({ role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] }))).status).toBe(403);
    expect((await request(app).post('/api/admin/admissions-ops/systems/check').set(as(null))).status).toBe(401);
    expect(mockRead).not.toHaveBeenCalled();
    expect(mockCheck).not.toHaveBeenCalled();
  });
  it('a failure is a 500 that says nothing is current, without internals', async () => {
    mockRead.mockRejectedValue(new Error('db down'));
    const r = await request(app).get('/api/admin/admissions-ops/systems').set(as(OWNER));
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/Nothing here is current/);
    expect(JSON.stringify(r.body)).not.toContain('db down');
  });
});
