jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
jest.mock('../../../services/admissionsOps/payments/paymentsOverview', () => ({ buildPayments: (...a: unknown[]) => mockBuild(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsPaymentsRoutes';

/** AO6.3 GET /payments through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-12-02T16:00:00.000Z';
const PAYLOAD = { generated_at: AT, checks: [], failures: [], plan_mix: { total: 0, source: 'app_colaberry', pulled_at: AT, plans: [] }, waiting_on_approval: [], rule: 'r' };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO6.3 GET /payments', () => {
  it('200 validated; 403 without the section; 500 leaks nothing', async () => {
    mockBuild.mockResolvedValue(PAYLOAD);
    expect((await request(app).get('/api/admin/admissions-ops/payments').set(as(OWNER))).status).toBe(200);
    expect((await request(app).get('/api/admin/admissions-ops/payments').set(as(NO_SECTION))).status).toBe(403);
    mockBuild.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get('/api/admin/admissions-ops/payments').set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
  it('a payload carrying an extra (card) field breaks the contract in development', async () => {
    mockBuild.mockResolvedValue({ ...PAYLOAD, failures: [{ enrollment_id: 'e', name: 'n', plan: 'monthly', what_happened: 'x', last_attempt: AT, step: 's', link: 'l', card_last4: '4242' }] });
    expect((await request(app).get('/api/admin/admissions-ops/payments').set(as(OWNER))).status).toBe(500);
  });
});
