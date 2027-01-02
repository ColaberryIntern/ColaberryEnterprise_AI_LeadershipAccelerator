import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { PickupCallViewResponse } from '../../../schemas/flyerJobSchemas';
import { fakeSource, memoryFlyerStore } from '../../../services/flyerJobs/__tests__/memoryFlyerStore';
import type { PickupCallDeps } from '../../../services/flyerJobs/flyerPickupCall';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import { loadVoiceConfig } from '../../../services/voice/voiceConfig';
import { createConnectAdminRouter } from '../connectRoutes';

/** FJ3 routes through the real guards. The voice side is a stub whose carrier must never be reached by a refused request. */
const token = (claims: object) => `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const BASE = '/api/admin/connect/flyer-jobs';
const NO_JOB = '0f1e0000-0000-4000-8000-00000000a001';
const PICKUP = { name: 'Sam Sample', store: 'Test print shop', address: '1 Sample St', order_ref: 'FX-4815', notes: null };
const ON = loadVoiceConfig({ VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550142', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test' });

async function appWith(over: Partial<PickupCallDeps> = {}) {
  const mem = memoryFlyerStore([fakeSource(1)]);
  const authorize = jest.fn(async () => ({ outcome: 'refused', reason: 'outside_call_hours' }));
  const pickupCall: PickupCallDeps = {
    agentVersion: async () => null, lastCall: async () => null, now: () => new Date(),
    testLab: () => ({ config: () => ON, ci: () => false, authorize }) as never, ...over,
  };
  const admin = createConnectAdminRouter({ store: memoryStore(), now: () => new Date(), code: () => 'cod222' }, undefined, undefined, undefined, undefined, undefined, undefined,
    { store: mem.store, mintToken: () => 'L'.repeat(43), baseUrl: 'https://example.test', pickupCall });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: admin }, true);
  const made = await request(app).post(BASE).set('Authorization', ALI).send({ name: 'Plano run', slug_prefix: 'flyer-p', pickup: PICKUP });
  const url = `${BASE}/${made.body.job.id}/pickup-call`;
  return { app, url, authorize, post: (body: object, auth = ALI, u = url) => request(app).post(`${u}/test`).set('Authorization', auth).send(body) };
}
const CLICK = { confirm: true, last_call_id: null };

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

it('401 without a login, 403 for another admin, and 403 for a scoped role trying to start a call', async () => {
  const x = await appWith();
  expect((await request(x.app).get(x.url)).status).toBe(401);
  expect((await request(x.app).post(`${x.url}/test`).send(CLICK)).status).toBe(401);
  const other = token({ email: 'someone@colaberry.com', role: 'admin', mgmt_role: 'admin' });
  expect((await request(x.app).get(x.url).set('Authorization', other)).status).toBe(403);
  expect((await x.post(CLICK, other)).status).toBe(403);
  // A scoped role holding this section as an extra may look, but not start a call.
  const scoped = token({ role: 'admin', mgmt_role: 'marketing', mgmt_extra_sections: ['synapse_connect'] });
  expect((await request(x.app).get(x.url).set('Authorization', scoped)).status).toBe(200);
  expect((await x.post(CLICK, scoped)).status).toBe(403);
  expect(x.authorize).not.toHaveBeenCalled();
});

it.each<[string, object]>([
  ['a phone number', { ...CLICK, phone: '+12145550100' }],
  ['a destination', { ...CLICK, destinationId: 'the-shop' }],
  ['no confirm', { last_call_id: null }],
  ['no last call', { confirm: true }],
])('%s in the body is a 400', async (_n, body) => {
  const x = await appWith();
  expect((await x.post(body)).status).toBe(400);
  expect(x.authorize).not.toHaveBeenCalled();
});

it('an unknown job is a 404 and a bad id a 400', async () => {
  const x = await appWith();
  expect((await x.post(CLICK, ALI, `${BASE}/${NO_JOB}/pickup-call`)).status).toBe(404);
  expect((await request(x.app).get(`${BASE}/${NO_JOB}/pickup-call`).set('Authorization', ALI)).status).toBe(404);
  expect((await x.post(CLICK, ALI, `${BASE}/nope/pickup-call`)).status).toBe(400);
});

it('the view says live calls are off and why a test cannot start; a click gets the same reason', async () => {
  const x = await appWith();
  const res = await request(x.app).get(x.url).set('Authorization', ALI);
  expect(res.status).toBe(200);
  expect(PickupCallViewResponse.safeParse(res.body).success).toBe(true);
  expect(res.body).toEqual({ live_calls: false, blocked: expect.stringMatching(/not set up in Voice Studio/), script: null, last_call: null });
  const click = await x.post(CLICK);
  expect(click.status).toBe(409);
  expect(click.body.error).toBe(res.body.blocked);
});

it('a database failure is a 500 in plain words, with no detail leaked', async () => {
  const x = await appWith({ lastCall: async () => { throw new Error('relation voice_calls secret detail'); } });
  const res = await request(x.app).get(x.url).set('Authorization', ALI);
  expect(res.status).toBe(500);
  expect(JSON.stringify(res.body)).not.toContain('secret detail');
});
