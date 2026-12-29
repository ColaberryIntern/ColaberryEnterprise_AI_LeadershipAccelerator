import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { memoryPrepareStore } from '../../../services/synapseConnect/__tests__/memoryPrepareStore';
import type { PrepareStore } from '../../../services/synapseConnect/prepareStore';
import { createConnectAdminRouter } from '../connectRoutes';

/** SC6.2a: POST/GET /api/admin/connect/contacts/:id/prepare through the real guards. Invented people only. */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const ID = 'c0de0000-0000-4000-8000-000000000001';
const URL = `/api/admin/connect/contacts/${ID}/prepare`;

function appWith(store?: PrepareStore, status = 'confirmed') {
  const mem = memoryPrepareStore({ now: Date.parse('2027-02-18T15:00:00Z') });
  mem.contacts.set(ID, { job: { id: ID, correlation_id: '7c0e0000-0000-4000-8000-000000000001', name: 'Jordan Reyes', title: null, company: null, email: null, phone: null,
    website: null, city: null, industry_id: null, interests: [], private_note: null, source_name: null }, status, attempts: 0, claimedAt: null, error: null });
  const deps: Deps = { store: memoryStore(), now: () => new Date('2027-02-18T15:00:00Z'), code: () => 'cod222' };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps, memoryContactDeps().deps, undefined, store ?? mem.store) }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, mem };
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('auth', () => {
  it.each([['post'], ['get']] as const)('%s: 401 without a session, 403 for an admin who is not the operator', async (m) => {
    const { app } = appWith();
    expect((await request(app)[m](URL)).status).toBe(401);
    expect((await request(app)[m](URL).set('Authorization', NOT_OPERATOR)).status).toBe(403);
  });
});

describe('POST .../prepare', () => {
  it('queues a confirmed contact and returns at once (202)', async () => {
    const { app, mem } = appWith();
    const r = await request(app).post(URL).set('Authorization', ALI);
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ outcome: 'started', prepare: { status: 'preparing', attempts: 0, max_attempts: 3, error_class: null, running: false } });
    expect(mem.contacts.get(ID)!.status).toBe('preparing');
  });

  it('a second tap while preparing changes nothing (200, already)', async () => {
    const { app } = appWith();
    await request(app).post(URL).set('Authorization', ALI);
    const r = await request(app).post(URL).set('Authorization', ALI);
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('already');
  });

  it('Retry: from prepare_failed it starts over at attempt 0 and clears the error', async () => {
    const { app, mem } = appWith(undefined, 'prepare_failed');
    Object.assign(mem.contacts.get(ID)!, { attempts: 3, error: 'UpstreamUnavailable' });
    const r = await request(app).post(URL).set('Authorization', ALI);
    expect(r.status).toBe(202);
    expect(r.body.prepare).toMatchObject({ status: 'preparing', attempts: 0, error_class: null });
  });

  it('409 for a contact that is not confirmed yet; 404 for an unknown or malformed id', async () => {
    expect((await request(appWith(undefined, 'captured').app).post(URL).set('Authorization', ALI)).status).toBe(409);
    const { app } = appWith();
    expect((await request(app).post('/api/admin/connect/contacts/c0de0000-0000-4000-8000-000000000009/prepare').set('Authorization', ALI)).status).toBe(404);
    expect((await request(app).post('/api/admin/connect/contacts/not-a-uuid/prepare').set('Authorization', ALI)).status).toBe(404);
  });

  it('a store failure answers 500 with a plain message and logs the error class', async () => {
    const broken = { ...memoryPrepareStore({ now: 0 }).store, request: async () => { throw Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }); } };
    const r = await request(appWith(broken).app).post(URL).set('Authorization', ALI);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: 'Something went wrong. Try again.' });
    expect(spies[2].mock.calls.map((c) => String(c[0])).join('\n')).toContain('SequelizeConnectionError');
  });
});

describe('GET .../prepare', () => {
  it('reports status, attempts, the last error class and whether a run holds the claim', async () => {
    const { app, mem } = appWith(undefined, 'preparing');
    Object.assign(mem.contacts.get(ID)!, { attempts: 2, error: 'TimeoutError', claimedAt: 1 });
    const r = await request(app).get(URL).set('Authorization', ALI);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ prepare: { status: 'preparing', attempts: 2, max_attempts: 3, error_class: 'TimeoutError', running: true } });
  });

  it('404 for an unknown contact', async () => {
    const { app } = appWith();
    expect((await request(app).get('/api/admin/connect/contacts/c0de0000-0000-4000-8000-000000000009/prepare').set('Authorization', ALI)).status).toBe(404);
  });
});
