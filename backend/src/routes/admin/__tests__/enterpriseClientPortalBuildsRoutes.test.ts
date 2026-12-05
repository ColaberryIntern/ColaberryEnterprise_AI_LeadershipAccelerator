/**
 * EV1.3 staff team builds through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client 404;
 * a good PUT upserts for the client's company (twice = same key, one row); a bad body is 400 and never reaches the database.
 */
const mockIntakeFind = jest.fn();
const mockQuery = jest.fn();
const mockStaffRead = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) }, ClientTeamBuild: {} }));
jest.mock('../../../services/clientPortal/clientPortalReads', () => ({ staffRead: (...a: unknown[]) => mockStaffRead(...a), clientRead: jest.fn() }));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalBuildsRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { buildKey } from '../../../services/clientPortal/staffTeamBuilds';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const URL = `/api/admin/enterprise-clients/${ID}/portal/builds`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const GOOD = { builderName: 'Dana Ruiz', builderEmail: 'dana@example.test', title: 'Invoice triage agent', stage: 'building', progress: 40, lastUpdate: 'Agent reads the inbox' };

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockResolvedValue(row({ org_id: 'org-1' }));
  mockQuery.mockResolvedValue([[], 1]);
  mockStaffRead.mockResolvedValue([row({ id: 'b1', builder_name: 'Dana Ruiz', builder_email: null, title: 'Invoice triage agent', stage: 'building', progress: 40, last_update: null, updated_at: '2026-12-04T15:00:00Z' })]);
});

describe('EV1.3 staff builds routes', () => {
  it('guards: 401 without a token, 403 for a mentor, 400 malformed id, 404 unknown client', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).get(URL).set('Authorization', MENTOR)).status).toBe(403);
    expect((await request(app).get('/api/admin/enterprise-clients/nope/portal/builds').set('Authorization', REVENUE)).status).toBe(400);
    mockIntakeFind.mockResolvedValue(null);
    expect((await request(app).get(URL).set('Authorization', REVENUE)).status).toBe(404);
  });

  it('GET lists the company builds, shaped', async () => {
    const r = await request(app).get(URL).set('Authorization', REVENUE);
    expect(r.status).toBe(200);
    expect(r.body.builds[0]).toMatchObject({ id: 'b1', builderName: 'Dana Ruiz', stage: 'building', progress: 40 });
    expect(mockStaffRead.mock.calls[0][1]).toBe('org-1');
  });

  it('PUT upserts for the company; the same build twice uses the same key', async () => {
    expect((await request(app).put(URL).set('Authorization', REVENUE).send(GOOD)).status).toBe(200);
    expect((await request(app).put(URL).set('Authorization', REVENUE).send({ ...GOOD, progress: 60 })).status).toBe(200);
    const [a, b] = mockQuery.mock.calls.map((c) => c[1].replacements);
    expect(a.orgId).toBe('org-1');
    expect(a.key).toBe(b.key);
    expect(mockQuery.mock.calls[0][0]).toContain('ON CONFLICT (org_id, client_key)');
    expect(buildKey({ builderName: 'X', builderEmail: 'DANA@example.test ', title: ' Invoice Triage Agent' })).toBe(buildKey({ builderName: 'Y', builderEmail: 'dana@example.test', title: 'invoice triage agent' }));
  });

  it.each([
    ['progress over 100', { ...GOOD, progress: 101 }], ['negative progress', { ...GOOD, progress: -1 }], ['unknown stage', { ...GOOD, stage: 'done' }],
    ['no title', { ...GOOD, title: '' }], ['extra field', { ...GOOD, orgId: 'other' }], ['bad email', { ...GOOD, builderEmail: 'nope' }],
    ['oversized title', { ...GOOD, title: 'x'.repeat(201) }],
  ])('PUT with %s is 400 and never writes', async (_n, body) => {
    expect((await request(app).put(URL).set('Authorization', REVENUE).send(body)).status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
