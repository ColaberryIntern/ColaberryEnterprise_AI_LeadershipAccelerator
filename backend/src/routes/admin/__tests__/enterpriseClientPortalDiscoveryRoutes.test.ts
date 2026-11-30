/**
 * EP2.1 staff Discovery routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown
 * client 404 on every route; bad bodies and ids 400; refusals keep their status; the resolved company is passed on.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listQuestionnaires: jest.fn(), createQuestionnaire: jest.fn(), updateQuestionnaire: jest.fn(), assignSectionByStaff: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffDiscovery', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffDiscovery');
  return { ...real, listQuestionnaires: (...a: unknown[]) => mockSvc.listQuestionnaires(...a), createQuestionnaire: (...a: unknown[]) => mockSvc.createQuestionnaire(...a),
    updateQuestionnaire: (...a: unknown[]) => mockSvc.updateQuestionnaire(...a), assignSectionByStaff: (...a: unknown[]) => mockSvc.assignSectionByStaff(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalDiscoveryRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { DiscoveryRefused } from '../../../services/clientPortal/discoveryShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/questionnaires`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'put' | 'post' | 'patch';
const ROUTES: Array<[Verb, string, unknown]> = [
  ['get', '', {}], ['post', '', { clientKey: 'k1' }], ['patch', `/${XID}`, { clientVisible: true }], ['put', `/sections/${XID}/assignee`, { enrollmentId: null }],
];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  for (const f of Object.values(mockSvc)) f.mockResolvedValue({});
});

describe('EP2.1 staff Discovery routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/questionnaires${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('passes the resolved company on; defaults the template; bad bodies and ids 400', async () => {
    await call('post', BASE, REVENUE).send({});
    expect(mockSvc.createQuestionnaire).toHaveBeenCalledWith('org-1', { template: 'standard' });
    await call('patch', `${BASE}/${XID}`, REVENUE).send({ status: 'closed' });
    expect(mockSvc.updateQuestionnaire).toHaveBeenCalledWith('org-1', XID, { status: 'closed' });
    await call('put', `${BASE}/sections/${XID}/assignee`, REVENUE).send({ enrollmentId: ID });
    expect(mockSvc.assignSectionByStaff).toHaveBeenCalledWith('org-1', XID, ID);
    expect((await call('post', BASE, REVENUE).send({ template: 'nope' })).status).toBe(400);
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({})).status).toBe(400);
    expect((await call('patch', `${BASE}/not-a-uuid`, REVENUE).send({ status: 'closed' })).status).toBe(400);
    expect((await call('put', `${BASE}/sections/${XID}/assignee`, REVENUE).send({ enrollmentId: 'x' })).status).toBe(400);
  });

  it('refusals keep their status; anything else is a 500', async () => {
    mockSvc.assignSectionByStaff.mockRejectedValueOnce(new DiscoveryRefused('not on the team', 400));
    expect((await call('put', `${BASE}/sections/${XID}/assignee`, REVENUE).send({ enrollmentId: ID })).status).toBe(400);
    mockSvc.updateQuestionnaire.mockRejectedValueOnce(new DiscoveryRefused('not found', 404));
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ status: 'closed' })).status).toBe(404);
    mockSvc.listQuestionnaires.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
