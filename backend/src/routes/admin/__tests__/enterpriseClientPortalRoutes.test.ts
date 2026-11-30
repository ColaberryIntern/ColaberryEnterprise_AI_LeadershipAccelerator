/**
 * EP1.1 staff switch routes, through the REAL section gate and real tokens:
 * 401 without a token, 403 for a mentor (no revenue section), 200 for the revenue role, 400 for a bad id
 * or body, 404 unknown client, 409 no business account yet, and pressing the switch twice is one upsert.
 */
const mockQuery = jest.fn();
const mockIntakeFind = jest.fn();
const mockPortalFind = jest.fn();
const mockMs = { list: jest.fn(), create: jest.fn(), update: jest.fn(), remove: jest.fn() };
jest.mock('../../../services/clientPortal/staffMilestones', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffMilestones');
  return {
    ...real,
    listMilestones: (...a: unknown[]) => mockMs.list(...a),
    createMilestone: (...a: unknown[]) => mockMs.create(...a),
    updateMilestone: (...a: unknown[]) => mockMs.update(...a),
    deleteMilestone: (...a: unknown[]) => mockMs.remove(...a),
  };
});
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
    expect(r.body).toEqual({ orgId: 'org-1', enabled: true, stage: 'discover' });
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

describe('EP1.3 staff stage and milestones', () => {
  const MS = `${URL}/milestones`;
  const MID = '22222222-3333-4444-8555-666666666666';
  const { MilestoneNotFound } = jest.requireActual('../../../services/clientPortal/staffMilestones');
  type Verb = 'get' | 'post' | 'patch' | 'delete' | 'put';
  const call = (verb: Verb, url: string, auth?: string) => {
    const r = request(app)[verb](url);
    return auth ? r.set('Authorization', auth) : r;
  };

  it('every milestone and stage route: 401 without a token, 403 for a mentor, never reaching the service', async () => {
    const routesUnderTest: Array<[Verb, string]> = [['get', MS], ['post', MS], ['patch', `${MS}/${MID}`], ['delete', `${MS}/${MID}`], ['put', `${URL}/stage`]];
    for (const [verb, url] of routesUnderTest) {
      expect((await call(verb, url).send({ title: 'x' })).status).toBe(401);
      expect((await call(verb, url, MENTOR).send({ title: 'x' })).status).toBe(403);
    }
    expect(Object.values(mockMs).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('every milestone and stage route: unknown client 404, malformed client id 400, never reaching the service', async () => {
    const valid = { title: 'Build', stage: 'build', status: 'done' };
    const routesUnderTest: Array<[Verb, (base: string) => string]> = [
      ['get', (b) => `${b}/milestones`], ['post', (b) => `${b}/milestones`], ['patch', (b) => `${b}/milestones/${MID}`],
      ['delete', (b) => `${b}/milestones/${MID}`], ['put', (b) => `${b}/stage`],
    ];
    for (const [verb, url] of routesUnderTest) {
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, url(URL), REVENUE).send(valid)).status).toBe(404);
      expect((await call(verb, url('/api/admin/enterprise-clients/not-a-uuid/portal'), REVENUE).send(valid)).status).toBe(400);
    }
    expect(Object.values(mockMs).every((fn) => fn.mock.calls.length === 0)).toBe(true);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('a malformed milestone id is 400 on delete too', async () => {
    expect((await call('delete', `${MS}/not-a-uuid`, REVENUE)).status).toBe(400);
    expect(mockMs.remove).not.toHaveBeenCalled();
  });

  it('stage: a known stage is saved as an upsert; anything else is 400', async () => {
    const r = await call('put', `${URL}/stage`, REVENUE).send({ stage: 'build' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ orgId: 'org-1', stage: 'build' });
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(org_id\) DO UPDATE SET stage = EXCLUDED\.stage/);
    for (const body of [{ stage: 'launch' }, {}, { stage: 'build', enabled: true }]) {
      expect((await call('put', `${URL}/stage`, REVENUE).send(body)).status).toBe(400);
    }
  });

  it('create, list, update, delete go to the service with the resolved company', async () => {
    mockMs.list.mockResolvedValue([{ id: MID }]);
    mockMs.create.mockResolvedValue({ created: true, milestone: { id: MID } });
    mockMs.update.mockResolvedValue({ id: MID, status: 'done' });
    mockMs.remove.mockResolvedValue(undefined);
    expect((await call('get', MS, REVENUE)).body).toEqual({ milestones: [{ id: MID }] });
    expect((await call('post', MS, REVENUE).send({ title: 'Build', clientKey: 'k1' })).body.created).toBe(true);
    expect(mockMs.create).toHaveBeenCalledWith('org-1', { title: 'Build', clientKey: 'k1' });
    expect((await call('patch', `${MS}/${MID}`, REVENUE).send({ status: 'done' })).body.milestone.status).toBe('done');
    expect(mockMs.update).toHaveBeenCalledWith('org-1', MID, { status: 'done' });
    expect((await call('delete', `${MS}/${MID}`, REVENUE)).body).toEqual({ deleted: true });
    expect(mockMs.remove).toHaveBeenCalledWith('org-1', MID);
  });

  it('400 for a malformed milestone or milestone id; 404 for another company\'s milestone', async () => {
    for (const body of [{}, { title: '' }, { title: 'x', dueOn: '2026-02-30' }, { title: 'x', orgId: 'org-evil' }]) {
      expect((await call('post', MS, REVENUE).send(body)).status).toBe(400);
    }
    expect((await call('patch', `${MS}/not-a-uuid`, REVENUE).send({ status: 'done' })).status).toBe(400);
    expect((await call('patch', `${MS}/${MID}`, REVENUE).send({})).status).toBe(400);
    expect(mockMs.create).not.toHaveBeenCalled();
    mockMs.update.mockRejectedValueOnce(new MilestoneNotFound());
    expect((await call('patch', `${MS}/${MID}`, REVENUE).send({ status: 'done' })).status).toBe(404);
    mockMs.remove.mockRejectedValueOnce(new MilestoneNotFound());
    expect((await call('delete', `${MS}/${MID}`, REVENUE)).status).toBe(404);
  });
});
