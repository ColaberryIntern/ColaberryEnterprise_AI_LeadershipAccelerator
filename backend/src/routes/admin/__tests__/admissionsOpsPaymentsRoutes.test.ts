jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
jest.mock('../../../services/admissionsOps/payments/paymentsOverview', () => ({ buildPayments: (...a: unknown[]) => mockBuild(...a) }));
// callerOf lives beside the agent routes; stub the intent service they load, as the identity route test does.
jest.mock('mssql', () => ({}));
jest.mock('../../../services/admissionsOps/intentService', () => ({ handleIntent: jest.fn(), decideApproval: jest.fn(), countOpenApprovals: jest.fn() }));
const mockApply = jest.fn();
jest.mock('../../../services/billing/invoicePaymentApply', () => ({ applyInvoicePayment: (...a: unknown[]) => mockApply(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsPaymentsRoutes';

/** AO6.3 GET /payments through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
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

describe('POST /students/:ref/invoice-payment', () => {
  const REF = '639512f9-622f-4cc4-ac91-7ca5d65eba1f';
  const URL = `/api/admin/admissions-ops/students/${REF}/invoice-payment`;
  const BODY = { payment_id: '159172611', plan: 'annual', confirm: false };
  const RESULT = { outcome: 'preview', reason: null, message: 'Ready', payment: { id: '159172611', amount_cents: 89400, status: 'Posted', paid_at: '2026-12-05T04:26:48.000Z' },
    price_cents: 178800, credit_cents: 89400, member_until: null };

  it('200 validated, and the actor is the signed-in person', async () => {
    mockApply.mockResolvedValue(RESULT);
    const r = await request(app).post(URL).set(as(OWNER)).send(BODY);
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('preview');
    expect(mockApply).toHaveBeenCalledWith(expect.objectContaining({ enrollmentId: REF, paymentId: '159172611', plan: 'annual', confirm: false, actorEmail: 'owner@example.test' }));
  });

  it('403 without the section; 403 when the Admissions agent asks (a person applies money)', async () => {
    expect((await request(app).post(URL).set(as(NO_SECTION)).send(BODY)).status).toBe(403);
    expect((await request(app).post(URL).set({ ...as(OWNER), 'x-ops-actor': 'agent' }).send(BODY)).status).toBe(403);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('401 with no token', async () => {
    expect((await request(app).post(URL).send(BODY)).status).toBe(401);
  });

  it('400 on a malformed payment id, plan, extra field, or student ref, before any work', async () => {
    for (const bad of [{ ...BODY, payment_id: '12a' }, { ...BODY, payment_id: 159172611 }, { ...BODY, plan: 'comp' }, { ...BODY, amount: 1 }, { payment_id: '1', plan: 'annual' }]) {
      expect((await request(app).post(URL).set(as(OWNER)).send(bad)).status).toBe(400);
    }
    expect((await request(app).post('/api/admin/admissions-ops/students/not-a-uuid/invoice-payment').set(as(OWNER)).send(BODY)).status).toBe(400);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it('500 leaks nothing', async () => {
    mockApply.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).post(URL).set(as(OWNER)).send({ ...BODY, confirm: true });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});
