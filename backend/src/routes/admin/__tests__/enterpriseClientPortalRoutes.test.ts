/**
 * EP1.1 staff switch routes, through the REAL section gate and real tokens:
 * 401 without a token, 403 for a mentor (no revenue section), 200 for the revenue role, 400 for a bad id
 * or body, 404 unknown client, 409 no business account yet, and pressing the switch twice is one upsert.
 */
const mockQuery = jest.fn();
const mockIntakeFind = jest.fn();
const mockPortalFind = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  Organization: { findOne: jest.fn() },
  OrgMember: { findOne: jest.fn() },
  ClientMember: { findOne: jest.fn() },
}));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalRoutes';
import { mgmtSectionGate, pathToSection } from '../../../middlewares/mgmtSectionGate';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const URL = `/api/admin/enterprise-clients/${ID}/portal`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ id: 'a', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockIntakeFind.mockResolvedValue(row({ org_id: 'org-1' }));
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  mockQuery.mockResolvedValue([[], 1]);
});
afterEach(() => errSpy.mockRestore());

describe('EP1.1 staff portal switch', () => {
  it('is classified under the revenue section', () => {
    expect(pathToSection(URL)).toBe('revenue');
  });

  it('401 without a token; 403 for a mentor; never reaches the database', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).put(URL).set('Authorization', MENTOR).send({ enabled: true })).status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('GET answers the switch state for the client\'s company', async () => {
    const r = await request(app).get(URL).set('Authorization', REVENUE);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ orgId: 'org-1', enabled: true });
    expect(mockIntakeFind).toHaveBeenCalledWith(ID);
  });

  it('400 for a malformed id or body', async () => {
    expect((await request(app).get('/api/admin/enterprise-clients/not-a-uuid/portal').set('Authorization', REVENUE)).status).toBe(400);
    for (const body of [{}, { enabled: 'yes' }, { enabled: true, orgId: 'org-evil' }]) {
      expect((await request(app).put(URL).set('Authorization', REVENUE).send(body)).status).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('404 for an unknown client, 409 before the business account exists', async () => {
    mockIntakeFind.mockResolvedValueOnce(null);
    expect((await request(app).put(URL).set('Authorization', REVENUE).send({ enabled: true })).status).toBe(404);
    mockIntakeFind.mockResolvedValueOnce(row({ org_id: null }));
    expect((await request(app).put(URL).set('Authorization', REVENUE).send({ enabled: true })).status).toBe(409);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('PUT twice is the same single upsert on the company row', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await request(app).put(URL).set('Authorization', REVENUE).send({ enabled: true });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ orgId: 'org-1', enabled: true });
    }
    expect(mockQuery).toHaveBeenCalledTimes(2);
    for (const [sql, opts] of mockQuery.mock.calls) {
      expect(sql).toMatch(/INSERT INTO client_portals \(org_id, enabled\)[\s\S]*ON CONFLICT \(org_id\) DO UPDATE SET enabled = EXCLUDED\.enabled/);
      expect(opts).toEqual({ replacements: { orgId: 'org-1', enabled: true } });
    }
  });

  it('a database failure is a 500, not a false success', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    const a = express();
    a.use(express.json());
    a.use(routes);
    a.use((_e: unknown, _q: express.Request, r: express.Response, _n: express.NextFunction) => { r.status(500).json({ error: 'x' }); });
    expect((await request(a).put(URL).set('Authorization', REVENUE).send({ enabled: true })).status).toBe(500);
  });
});
