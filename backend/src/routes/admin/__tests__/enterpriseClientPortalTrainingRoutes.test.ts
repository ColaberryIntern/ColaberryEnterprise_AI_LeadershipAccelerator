/**
 * EP3.2 staff training routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client 404
 * on every route; approving twice reaches the service twice (the service sends once); bad seats 400; a 503 from a failed
 * send keeps its status; the company and the staff member are passed on.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { staffTraining: jest.fn(), setSeats: jest.fn(), approveInvite: jest.fn(), declineInvite: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffTraining', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffTraining');
  return { ...real, staffTraining: (...a: unknown[]) => mockSvc.staffTraining(...a), setSeats: (...a: unknown[]) => mockSvc.setSeats(...a),
    approveInvite: (...a: unknown[]) => mockSvc.approveInvite(...a), declineInvite: (...a: unknown[]) => mockSvc.declineInvite(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalTrainingRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { TrainingRefused } from '../../../services/clientPortal/trainingShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/training`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'put' | 'post';
const ROUTES: Array<[Verb, string, unknown]> = [['get', '', {}], ['put', '/seats', { seats: 5 }], ['post', `/invites/${XID}/approve`, {}], ['post', `/invites/${XID}/decline`, {}]];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  for (const f of Object.values(mockSvc)) f.mockResolvedValue({});
});

describe('EP3.2 staff training routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/training${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('seats and approvals pass the company and staff id on; approving twice reaches the service twice (it sends once)', async () => {
    await call('put', `${BASE}/seats`, REVENUE).send({ seats: 5 });
    expect(mockSvc.setSeats).toHaveBeenCalledWith('org-1', 5);
    for (let i = 0; i < 2; i += 1) await call('post', `${BASE}/invites/${XID}/approve`, REVENUE).send({});
    expect(mockSvc.approveInvite.mock.calls).toEqual([['org-1', XID, 'a1'], ['org-1', XID, 'a1']]);
  });

  it('bad seats 400; a failed send 503 keeps its status; anything else 500', async () => {
    for (const seats of [-1, 2.5, 'five', 20000]) expect((await call('put', `${BASE}/seats`, REVENUE).send({ seats })).status).toBe(400);
    expect((await call('post', `${BASE}/invites/not-a-uuid/approve`, REVENUE).send({})).status).toBe(400);
    mockSvc.approveInvite.mockRejectedValueOnce(new TrainingRefused('could not send', 503));
    expect((await call('post', `${BASE}/invites/${XID}/approve`, REVENUE).send({})).status).toBe(503);
    mockSvc.staffTraining.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
