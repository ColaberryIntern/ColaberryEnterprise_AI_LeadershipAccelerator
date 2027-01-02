import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { fakeSource, memoryFlyerStore } from '../../../services/flyerJobs/__tests__/memoryFlyerStore';
import { createConnectAdminRouter } from '../connectRoutes';
import { AdminJobViewResponse, CreateJobResponse, JobListResponse } from '../../../schemas/flyerJobSchemas';
import { hashFlyerToken } from '../../../services/flyerJobs/flyerToken';

/**
 * FJ1 admin API through the real guards (requireAdmin, requireSection('synapse_connect'), requireConnectOperator) with
 * the in-memory FlyerStore: auth on every route, create (link once), validation, the job view, pickup, mark paid, the
 * photo route and the purge.
 */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'someone@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const BASE = '/api/admin/connect/flyer-jobs';
const LINK_TOKEN = 'L'.repeat(43);
const JOB = '0f1e0000-0000-4000-8000-00000000a001';
const DROP = '0f1e0000-0000-4000-8000-00000000b001';

function appWith() {
  const mem = memoryFlyerStore([1, 2, 3].map((n) => fakeSource(n)).concat(fakeSource(9, 'other-source')));
  const photos = new Map<string, Buffer>();
  const removed: string[] = [];
  const admin = createConnectAdminRouter({ store: memoryStore(), now: () => new Date('2026-12-30T18:00:00Z'), code: () => 'cod222' },
    undefined, undefined, undefined, undefined, undefined, undefined,
    { store: mem.store, mintToken: () => LINK_TOKEN, baseUrl: 'https://example.test', now: () => new Date('2027-06-01T00:00:00Z'),
      readPhoto: async (ref) => { const b = photos.get(ref); if (!b) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return b; },
      removePhoto: async (ref) => { removed.push(ref); photos.delete(ref); } });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: admin }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, mem, photos, removed };
}
const create = (app: express.Express, body: object) => request(app).post(BASE).set('Authorization', ALI).send(body);

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('auth', () => {
  it.each([
    ['get', BASE], ['post', BASE], ['get', `${BASE}/${JOB}`], ['patch', `${BASE}/${JOB}/pickup`], ['post', `${BASE}/${JOB}/mark-paid`],
    ['get', `${BASE}/${JOB}/drops/${DROP}/photo`], ['post', `${BASE}/purge-photos`],
  ] as const)('%s %s: 401 without a token or with garbage, 403 for an admin who is not the operator', async (m, u) => {
    const { app, mem } = appWith();
    expect((await request(app)[m](u).send({ name: 'x', slug_prefix: 'flyer-p' })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', 'Bearer garbage').send({})).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', NOT_OPERATOR).send({ name: 'x', slug_prefix: 'flyer-p' })).status).toBe(403);
    expect(await mem.store.listJobs(10)).toEqual([]);
  });
});

describe('create', () => {
  it('creates a job from a slug prefix (201), returns the link once, and stores only the token hash', async () => {
    const { app, mem } = appWith();
    const res = await create(app, { name: 'Plano run', slug_prefix: 'flyer-p', pickup: { store: 'Print shop', address: '1 Test St', order_ref: 'ORD-1' } });
    expect(res.status).toBe(201);
    expect(CreateJobResponse.safeParse(res.body).success).toBe(true);
    expect(res.body).toMatchObject({ link: `https://example.test/flyer/${LINK_TOKEN}`, cards: 3, job: { status: 'open', pickup: { store: 'Print shop', notes: null } } });
    expect(await mem.store.findJobByTokenHash(hashFlyerToken(LINK_TOKEN))).not.toBeNull();
    const list = await request(app).get(BASE).set('Authorization', ALI);
    expect(JobListResponse.safeParse(list.body).success).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(LINK_TOKEN);
    expect(list.body.jobs[0]).toMatchObject({ name: 'Plano run', total: 3, verified: 0, skipped: 0 });
  });

  it('round 1 size: 30 sources (P01 to P30) by prefix or by ids, with the handoff QR and card list in the one answer', async () => {
    const thirty = Array.from({ length: 30 }, (_v, i) => fakeSource(i + 1));
    const mem = memoryFlyerStore([...thirty, fakeSource(99, 'other-source')]);
    const admin = createConnectAdminRouter({ store: memoryStore(), now: () => new Date(), code: () => 'cod333' }, undefined, undefined, undefined, undefined, undefined, undefined,
      { store: mem.store, mintToken: () => LINK_TOKEN, baseUrl: 'https://example.test' });
    const app = express();
    app.use(express.json());
    mountSynapseConnect(app, { adminRouter: admin }, true);
    const byPrefix = await create(app, { name: 'Round 1', slug_prefix: 'flyer-p' });
    expect(byPrefix.status).toBe(201);
    expect(byPrefix.body.cards).toBe(30);
    expect(byPrefix.body.card_list.map((c: { code: string }) => c.code)).toEqual(thirty.map((s) => s.code));
    expect(byPrefix.body.qr_svg).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
    const byIds = await create(app, { name: 'Round 1 by ids', source_ids: thirty.map((s) => s.id) });
    expect(byIds.body.cards).toBe(30);
    const view = await request(app).get(`${BASE}/${byIds.body.job.id}`).set('Authorization', ALI);
    expect(view.body.progress).toEqual({ verified: 0, skipped: 0, total: 30 });
  });

  it('creates from source ids in the order given, ignoring a repeated id', async () => {
    const { app, mem } = appWith();
    const ids = [fakeSource(3).id, fakeSource(1).id, fakeSource(3).id];
    const res = await create(app, { name: 'Two cards', source_ids: ids });
    expect(res.status).toBe(201);
    expect((await mem.store.cards(res.body.job.id)).map((c) => c.code)).toEqual(['c00003', 'c00001']);
  });

  it.each([
    ['no name', { slug_prefix: 'flyer-p' }],
    ['both ids and a prefix', { name: 'x', slug_prefix: 'flyer-p', source_ids: [fakeSource(1).id] }],
    ['neither ids nor a prefix', { name: 'x' }],
    ['a prefix too short to be safe', { name: 'x', slug_prefix: 'fl' }],
    ['a prefix with a wildcard', { name: 'x', slug_prefix: 'flyer%' }],
    ['a bad id', { name: 'x', source_ids: ['nope'] }],
    ['an extra field', { name: 'x', slug_prefix: 'flyer-p', token: 'mine' }],
  ])('refuses %s with 400', async (_l, body) => {
    const { app, mem } = appWith();
    expect((await create(app, body)).status).toBe(400);
    expect(await mem.store.listJobs(10)).toEqual([]);
  });

  it('refuses unknown source ids, and a prefix that matches nothing, with 400 and a reason', async () => {
    const { app } = appWith();
    const unknown = await create(app, { name: 'x', source_ids: ['0f1e0000-0000-4000-8000-0000000fffff'] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error_class).toBe('UnknownSources');
    const none = await create(app, { name: 'x', slug_prefix: 'zzz-nothing' });
    expect(none.body.error_class).toBe('NoSources');
  });
});

describe('job view, pickup, paid, photos, purge', () => {
  async function withDrop() {
    const w = appWith();
    const res = await create(w.app, { name: 'Run', slug_prefix: 'flyer-p' });
    const id = res.body.job.id as string;
    const job = (await w.mem.store.getJob(id))!;
    const [card] = await w.mem.store.cards(id);
    const out = await w.mem.store.recordDrop(id, card.card_id,
      { kind: 'placed', lat: 32.9, lng: -96.8, accuracy_m: 7, place_type: 'gym', photo_ref: `flyer/${'b'.repeat(32)}.jpg`, correlation_id: 'c' },
      () => ({ outcome: 'verified' }), () => 'gym @ 32.90000,-96.80000');
    w.photos.set(`flyer/${'b'.repeat(32)}.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    return { ...w, id, job, dropId: out.kind === 'recorded' ? out.drop.id : '' };
  }

  it('the view carries progress, cards, drops with a photo flag, and the pin box; never cached', async () => {
    const { app, id } = await withDrop();
    const res = await request(app).get(`${BASE}/${id}`).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(AdminJobViewResponse.safeParse(res.body).success).toBe(true);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.progress).toEqual({ verified: 1, skipped: 0, total: 3 });
    expect(res.body.drops[0]).toMatchObject({ outcome: 'verified', place_type: 'gym', lat: 32.9, lng: -96.8, has_photo: true, code: 'c00001' });
    expect(res.body.box).toEqual({ minLat: 32.55, maxLat: 33.4, minLng: -97.55, maxLng: -96.4 });
  });

  it('a missing job is 404 and a malformed id 400', async () => {
    const { app } = appWith();
    expect((await request(app).get(`${BASE}/${JOB}`).set('Authorization', ALI)).status).toBe(404);
    expect((await request(app).get(`${BASE}/nope`).set('Authorization', ALI)).status).toBe(400);
  });

  it('updates the pickup fields (blank becomes empty), and refuses an oversized field', async () => {
    const { app, id } = await withDrop();
    const res = await request(app).patch(`${BASE}/${id}/pickup`).set('Authorization', ALI).send({ store: 'Shop B', address: '  ', notes: 'Ask at the desk' });
    expect(res.status).toBe(200);
    expect(res.body.job.pickup).toEqual({ name: null, store: 'Shop B', address: null, order_ref: null, notes: 'Ask at the desk' });
    expect((await request(app).patch(`${BASE}/${id}/pickup`).set('Authorization', ALI).send({ store: 'x'.repeat(201) })).status).toBe(400);
    expect((await request(app).patch(`${BASE}/${JOB}/pickup`).set('Authorization', ALI).send({ store: 'x' })).status).toBe(404);
  });

  it('mark paid sets paid_at once; a repeat keeps the first time', async () => {
    const { app, id } = await withDrop();
    const first = await request(app).post(`${BASE}/${id}/mark-paid`).set('Authorization', ALI);
    expect(first.status).toBe(200);
    expect(first.body.job).toMatchObject({ status: 'paid', paid_at: expect.any(String) });
    const again = await request(app).post(`${BASE}/${id}/mark-paid`).set('Authorization', ALI);
    expect(again.body.job.paid_at).toBe(first.body.job.paid_at);
    expect((await request(app).post(`${BASE}/${JOB}/mark-paid`).set('Authorization', ALI)).status).toBe(404);
  });

  it('serves a drop photo to the operator only, as a private JPEG; a drop with no photo, or a gone file, is 404', async () => {
    const { app, id, dropId, photos } = await withDrop();
    const res = await request(app).get(`${BASE}/${id}/drops/${dropId}/photo`).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect((await request(app).get(`${BASE}/${JOB}/drops/${dropId}/photo`).set('Authorization', ALI)).status).toBe(404);
    photos.clear();
    expect((await request(app).get(`${BASE}/${id}/drops/${dropId}/photo`).set('Authorization', ALI)).status).toBe(404);
  });

  it('purge deletes photos of jobs paid 90+ days ago and is idempotent', async () => {
    const { app, id, mem, removed } = await withDrop();
    expect((await request(app).post(`${BASE}/purge-photos`).set('Authorization', ALI)).body).toEqual({ due: 0, purged: 0, failed: 0 });
    mem.setPaidAt(id, '2027-01-01T00:00:00.000Z');
    expect((await request(app).post(`${BASE}/purge-photos`).set('Authorization', ALI)).body).toEqual({ due: 1, purged: 1, failed: 0 });
    expect((await request(app).post(`${BASE}/purge-photos`).set('Authorization', ALI)).body).toEqual({ due: 0, purged: 0, failed: 0 });
    expect(removed).toEqual([`flyer/${'b'.repeat(32)}.jpg`]);
  });
});
