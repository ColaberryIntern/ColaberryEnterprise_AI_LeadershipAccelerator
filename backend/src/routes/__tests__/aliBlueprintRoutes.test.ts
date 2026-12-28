import express from 'express';
import request from 'supertest';
import { mountSynapseConnect } from '../../services/synapseConnect/mount';
import type { BlueprintDeps } from '../../services/synapseConnect/connectBlueprint';
import { answered, BLUEPRINT_TEST_DAYS_MS, CHECK, KEY, NOW, SID, world } from '../../services/synapseConnect/__tests__/memoryBlueprintWorld';
import { ALI_PUBLIC_BASE, createAliPublicRouter } from '../aliPublicRoutes';
import { BLUEPRINT_PER_SESSION, NOINDEX } from '../aliBlueprintRoutes';

/**
 * SC4.4: POST /api/ali/session/:id/blueprint and GET /api/ali/b/:token through the real public router and
 * mountSynapseConnect, with the in-memory world (memoryBlueprintWorld.ts). The Postgres version is
 * services/synapseConnect/__tests__/connectBlueprint.integration.test.ts (CI integration tier).
 */
let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined)); });
afterEach(() => spies.forEach((s) => s.mockRestore()));
const logText = () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n');
const lines = () => logText().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

function appWith(w: ReturnType<typeof world>, opts: { enabled?: boolean; deps?: Partial<BlueprintDeps> } = {}) {
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { publicRouter: createAliPublicRouter({ blueprint: { ...w.deps, ...opts.deps } }) }, opts.enabled ?? true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return app;
}

const url = (id = SID) => `${ALI_PUBLIC_BASE}/session/${id}/blueprint`;
const body = (o: Record<string, unknown> = {}) => ({ key: KEY, inputs: CHECK, ...o });

describe('POST /api/ali/session/:id/blueprint', () => {
  it('link only: 200 with the private path, its expiry and no email; noindex and no-store', async () => {
    const w = world();
    await answered(w);
    const res = await request(appWith(w)).post(url()).send(body());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ path: '/ali/b/tok00000000000000000000000000001', expires_at: new Date(NOW.getTime() + BLUEPRINT_TEST_DAYS_MS).toISOString(), email: 'none' });
    expect(res.headers['x-robots-tag']).toBe(NOINDEX);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('link plus email: email sent, and the answer never carries a lead id or the address', async () => {
    const w = world();
    await answered(w);
    const res = await request(appWith(w)).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }));
    expect(res.body).toMatchObject({ email: 'sent' });
    expect(JSON.stringify(res.body)).not.toMatch(/dana|50\d/);
    expect(w.delivered).toHaveLength(1);
  });

  it('replay: the same request twice gives the same link, one lead and one email', async () => {
    const w = world();
    await answered(w);
    const app = appWith(w);
    const a = await request(app).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }));
    const b = await request(app).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }));
    expect(b.body.path).toBe(a.body.path);
    expect(w.leads).toHaveLength(1);
    expect(w.delivered).toHaveLength(1);
  });

  it('send failure then retry: not_sent with the link in hand, then sent, one email in all', async () => {
    const w = world({ failFirstSends: 1 });
    await answered(w);
    const app = appWith(w);
    const first = await request(app).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }));
    expect(first.status).toBe(200);
    expect(first.body.email).toBe('not_sent');
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/b/${first.body.path.split('/').pop()}`)).status).toBe(200);
    expect((await request(app).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }))).body.email).toBe('sent');
    expect(w.delivered).toHaveLength(1);
  });

  it.each([
    ['a bad email', { name: 'Dana', email: 'nope' }, ['email'], 'Check your email address.'],
    ['an email without a name', { email: 'dana@example.com' }, ['name'], 'Add your name to send the email.'],
    ['an unknown field', { phone: '2145550100' }, ['body'], 'Check your details and try again.'],
  ])('%s answers 400 with field names only', async (_w, extra, fields, error) => {
    const w = world();
    await answered(w);
    const res = await request(appWith(w)).post(url()).send(body(extra));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error, fields });
    expect(logText()).not.toContain('dana@example.com');
    expect(w.rows.get(SID)!.blueprint_token).toBeNull();
  });

  it.each([
    ['an unknown session', 'aaaaaaaa-0000-4000-8000-000000000000', true, KEY, 404],
    ['no answer yet', SID, false, KEY, 409],
    ['a key that was not offered', SID, true, 'healthcare.prior_auth', 422],
  ])('%s answers %#', async (_w, sid, answer, key, status) => {
    const w = world();
    if (answer) await answered(w);
    expect((await request(appWith(w)).post(url(sid)).send(body({ key }))).status).toBe(status);
  });

  it('the sixth call in 15 minutes on one session answers 429 (the leadRateLimiter strictness)', async () => {
    expect(BLUEPRINT_PER_SESSION).toBe(5);
    const w = world();
    await answered(w);
    const app = appWith(w);
    for (let i = 0; i < BLUEPRINT_PER_SESSION; i += 1) await request(app).post(url()).send(body()).expect(200);
    expect((await request(app).post(url()).send(body())).status).toBe(429);
  });

  it('a store failure answers a plain 500 and logs the class, never the email', async () => {
    const w = world();
    await answered(w);
    const store = { ...w.deps.store, claimToken: async () => { throw Object.assign(new Error('dana@example.com broke it'), { name: 'SequelizeConnectionError' }); } };
    const res = await request(appWith(w, { deps: { store } })).post(url()).send(body({ name: 'Dana Reyes', email: 'dana@example.com' }));
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'That did not go through. Try again.' });
    expect(lines().find((l) => l.event === 'synapse_connect_blueprint_failed')?.error_class).toBe('SequelizeConnectionError');
    expect(logText()).not.toContain('dana@example.com');
  });

  it('with the flag off neither route exists', async () => {
    const w = world();
    await answered(w);
    const app = appWith(w, { enabled: false });
    expect((await request(app).post(url()).send(body())).status).toBe(404);
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/b/tok00000000000000000000000000001`)).body).toEqual({ error: 'Not found' });
  });
});

describe('GET /api/ali/b/:token', () => {
  async function savedApp() {
    const w = world();
    await answered(w);
    const app = appWith(w);
    const { body: saved } = await request(app).post(url()).send(body());
    return { w, app, token: String(saved.path).split('/').pop()! };
  }

  it('a live link: the blueprint and its figures, noindex and no-store', async () => {
    const { app, token } = await savedApp();
    const res = await request(app).get(`${ALI_PUBLIC_BASE}/b/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBe(NOINDEX);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.blueprint).toMatchObject({ industry_name: 'Construction', selected: { key: KEY, inputs: CHECK, figures: { recovered: 42_120, hours: 1_404 } } });
  });

  it('an expired link answers 404, still noindex', async () => {
    const { w, app, token } = await savedApp();
    w.setNow(new Date(NOW.getTime() + BLUEPRINT_TEST_DAYS_MS));
    const res = await request(app).get(`${ALI_PUBLIC_BASE}/b/${token}`);
    expect(res.status).toBe(404);
    expect(res.headers['x-robots-tag']).toBe(NOINDEX);
  });

  it.each(['tok00000000000000000000000000099', 'short', '%2e%2e%2fadmin'])('%s answers 404', async (token) => {
    const { app } = await savedApp();
    expect((await request(app).get(`${ALI_PUBLIC_BASE}/b/${token}`)).status).toBe(404);
  });
});
