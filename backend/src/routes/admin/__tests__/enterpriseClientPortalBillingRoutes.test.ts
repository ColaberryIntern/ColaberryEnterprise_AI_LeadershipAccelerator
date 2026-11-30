/**
 * EP3.1 staff billing routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client 404
 * on every route; a double POST with the same key reaches the service with that key (it inserts once); keyless, fractional
 * or negative money and unknown statuses 400; refusals keep their status; the company is passed on.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { staffBilling: jest.fn(), createContract: jest.fn(), updateContract: jest.fn(), createInvoice: jest.fn(), updateInvoice: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffBilling', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffBilling');
  return { ...real, staffBilling: (...a: unknown[]) => mockSvc.staffBilling(...a), createContract: (...a: unknown[]) => mockSvc.createContract(...a), updateContract: (...a: unknown[]) => mockSvc.updateContract(...a),
    createInvoice: (...a: unknown[]) => mockSvc.createInvoice(...a), updateInvoice: (...a: unknown[]) => mockSvc.updateInvoice(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalBillingRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { BillingRefused } from '../../../services/clientPortal/billingShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/billing`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'post' | 'patch';
const INV = { number: 'INV-1', description: 'Signing', amountCents: 1500000, clientKey: 'i-1' };
const ROUTES: Array<[Verb, string, unknown]> = [
  ['get', '', {}], ['post', '/contracts', { title: 'Pilot', clientKey: 'c-1' }], ['patch', `/contracts/${XID}`, { status: 'sent' }], ['post', '/invoices', INV], ['patch', `/invoices/${XID}`, { status: 'paid' }],
];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  for (const f of Object.values(mockSvc)) f.mockResolvedValue({});
});

describe('EP3.1 staff billing routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/billing${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('AUTH-SET double POST: the same key reaches the service both times; defaults applied; the company passed on', async () => {
    for (let i = 0; i < 2; i += 1) expect((await call('post', `${BASE}/invoices`, REVENUE).send(INV)).status).toBe(200);
    expect(mockSvc.createInvoice.mock.calls.map((c) => [c[0], c[1].clientKey, c[1].status])).toEqual([['org-1', 'i-1', 'draft'], ['org-1', 'i-1', 'draft']]);
    await call('patch', `${BASE}/invoices/${XID}`, REVENUE).send({ status: 'paid', paidOn: '2026-11-30' });
    expect(mockSvc.updateInvoice).toHaveBeenCalledWith('org-1', XID, { status: 'paid', paidOn: '2026-11-30' });
  });

  it('keyless, fractional or negative money and unknown statuses 400; refusals keep their status; anything else 500', async () => {
    expect((await call('post', `${BASE}/invoices`, REVENUE).send({ ...INV, clientKey: undefined })).status).toBe(400);
    expect((await call('post', `${BASE}/invoices`, REVENUE).send({ ...INV, amountCents: 99.5 })).status).toBe(400);
    expect((await call('post', `${BASE}/invoices`, REVENUE).send({ ...INV, amountCents: -1 })).status).toBe(400);
    expect((await call('patch', `${BASE}/contracts/${XID}`, REVENUE).send({ status: 'void' })).status).toBe(400);
    mockSvc.updateInvoice.mockRejectedValueOnce(new BillingRefused('A paid invoice keeps its amount', 409));
    expect((await call('patch', `${BASE}/invoices/${XID}`, REVENUE).send({ amountCents: 1 })).status).toBe(409);
    mockSvc.staffBilling.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
