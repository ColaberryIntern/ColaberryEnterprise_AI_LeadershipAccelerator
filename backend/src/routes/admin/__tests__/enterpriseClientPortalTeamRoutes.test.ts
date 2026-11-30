/**
 * EP1.7 staff team routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown
 * client 404 on every route; bad bodies and ids 400; refusals keep their status (owner locked 400, not on the
 * team 404); the resolved company is passed through.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { teamOverview: jest.fn(), setMemberRole: jest.fn(), assignOurTeam: jest.fn(), removeOurTeam: jest.fn(), updateAccessRequest: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffTeam', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffTeam');
  return { ...real, teamOverview: (...a: unknown[]) => mockSvc.teamOverview(...a), setMemberRole: (...a: unknown[]) => mockSvc.setMemberRole(...a),
    assignOurTeam: (...a: unknown[]) => mockSvc.assignOurTeam(...a), removeOurTeam: (...a: unknown[]) => mockSvc.removeOurTeam(...a), updateAccessRequest: (...a: unknown[]) => mockSvc.updateAccessRequest(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalTeamRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const { TeamRefused } = jest.requireActual('../../../services/clientPortal/staffTeam');
const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/team`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'put' | 'post' | 'delete' | 'patch';
const ROUTES: Array<[Verb, string, unknown]> = [
  ['get', '', {}], ['put', `/members/${XID}/role`, { portalRole: 'viewer' }], ['post', '/ours', { adminUserId: XID, role: 'account_lead' }],
  ['delete', `/ours/${XID}`, {}], ['patch', `/access-requests/${XID}`, { status: 'granted' }],
];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => { jest.clearAllMocks(); mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' })); });

describe('EP1.7 staff team routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/team${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('pass-through with the resolved company; bad bodies and ids 400; refusals keep their status', async () => {
    mockSvc.setMemberRole.mockResolvedValue({});
    await call('put', `${BASE}/members/${XID}/role`, REVENUE).send({ portalRole: 'contributor' });
    expect(mockSvc.setMemberRole).toHaveBeenCalledWith('org-1', XID, 'contributor');
    for (const [verb, p, body] of [['put', `/members/${XID}/role`, { portalRole: 'owner' }], ['put', '/members/nope/role', { portalRole: 'viewer' }],
      ['post', '/ours', { adminUserId: 'nope', role: 'account_lead' }], ['patch', `/access-requests/${XID}`, {}]] as const) {
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(400);
    }
    mockSvc.setMemberRole.mockRejectedValueOnce(new TeamRefused('The owner and managers are always admin', 400));
    expect((await call('put', `${BASE}/members/${XID}/role`, REVENUE).send({ portalRole: 'viewer' })).status).toBe(400);
    mockSvc.setMemberRole.mockRejectedValueOnce(new TeamRefused('not on the team', 404));
    expect((await call('put', `${BASE}/members/${XID}/role`, REVENUE).send({ portalRole: 'viewer' })).status).toBe(404);
  });
});
