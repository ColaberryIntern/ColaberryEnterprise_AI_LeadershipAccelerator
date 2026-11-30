/**
 * EP2.4 staff Decision routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client 404
 * on every route; a double POST with the same key reaches the service with that key (the service inserts once); a
 * keyless or bad body 400; refusals keep their status; the company and the staff member are passed on.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listDecisions: jest.fn(), createDecision: jest.fn(), setDecisionVisibility: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffDecisions', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffDecisions');
  return { ...real, listDecisions: (...a: unknown[]) => mockSvc.listDecisions(...a), createDecision: (...a: unknown[]) => mockSvc.createDecision(...a), setDecisionVisibility: (...a: unknown[]) => mockSvc.setDecisionVisibility(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalDecisionRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { DecisionRefused } from '../../../services/clientPortal/decisionShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/decisions`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'post' | 'patch';
const NEW = { question: 'Round retainage to the nearest dollar?', clientVisible: true, clientKey: 'd-1' };
const ROUTES: Array<[Verb, string, unknown]> = [['get', '', {}], ['post', '', NEW], ['patch', `/${XID}`, { clientVisible: false }]];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  mockSvc.listDecisions.mockResolvedValue([]);
  mockSvc.createDecision.mockResolvedValue({ id: 'd1', created: true });
  mockSvc.setDecisionVisibility.mockResolvedValue({});
});

describe('EP2.4 staff Decision routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/decisions${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('AUTH-SET double POST: the same key reaches the service both times; the company and staff id are passed on', async () => {
    for (let i = 0; i < 2; i += 1) expect((await call('post', BASE, REVENUE).send(NEW)).status).toBe(200);
    expect(mockSvc.createDecision.mock.calls.map((c) => [c[0], c[1], c[2].clientKey])).toEqual([['org-1', 'a1', 'd-1'], ['org-1', 'a1', 'd-1']]);
    await call('patch', `${BASE}/${XID}`, REVENUE).send({ clientVisible: false });
    expect(mockSvc.setDecisionVisibility).toHaveBeenCalledWith('org-1', XID, false);
  });

  it('keyless or bad bodies 400; refusals keep their status; anything else 500', async () => {
    expect((await call('post', BASE, REVENUE).send({ question: 'Q', clientVisible: true })).status).toBe(400);
    expect((await call('post', BASE, REVENUE).send({ ...NEW, question: '' })).status).toBe(400);
    expect((await call('patch', `${BASE}/not-a-uuid`, REVENUE).send({ clientVisible: true })).status).toBe(400);
    mockSvc.setDecisionVisibility.mockRejectedValueOnce(new DecisionRefused('answered', 409));
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ clientVisible: false })).status).toBe(409);
    mockSvc.listDecisions.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
