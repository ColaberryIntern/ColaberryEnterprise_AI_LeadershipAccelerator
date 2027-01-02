import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { createFlyerPublicRouter, type FlyerPublicDeps } from '../flyerPublicRoutes';
import { FLYER_PHOTO_MAX_BYTES, FLYER_UPLOAD_TMP_DIR, storeFlyerPhoto, flyerPhotoPath } from '../../config/flyerUpload';
import { createFlyerJob } from '../../services/flyerJobs/flyerJobService';
import { fakeSource, memoryFlyerStore } from '../../services/flyerJobs/__tests__/memoryFlyerStore';
import { DropReplyResponse, TaskerViewResponse } from '../../schemas/flyerJobSchemas';

/**
 * FJ1 tasker routes through the real router, upload middleware and photo store (into a temp directory), with an
 * in-memory FlyerStore. Coordinates are made up. The SQL store's lock and unique index run in flyerJobStore.integration.
 */
const TOKEN = 'A'.repeat(43);
const NO_PICKUP = { name: null, store: null, address: null, order_ref: null, notes: null };
let dir: string;
let jpeg: Buffer;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flyer-routes-'));
  jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } }).jpeg().toBuffer();
});
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

let spies: jest.SpyInstance[] = [];
beforeEach(() => { spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined)); });
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

async function world() {
  const mem = memoryFlyerStore([fakeSource(1), fakeSource(2), fakeSource(3)]);
  const { job } = await createFlyerJob({ name: 'Test flyer job', source_ids: [1, 2, 3].map((n) => fakeSource(n).id), pickup: { ...NO_PICKUP, store: 'Print shop' } },
    null, { store: mem.store, mintToken: () => TOKEN, baseUrl: 'https://example.test' });
  const removed: string[] = [];
  const alerts: string[] = [];
  const deps: FlyerPublicDeps = {
    store: mem.store,
    storePhoto: (p) => storeFlyerPhoto(p, dir),
    removePhoto: async (ref) => { removed.push(ref); await fs.promises.rm(flyerPhotoPath(ref, dir), { force: true }); },
    alert: { send: async (m) => { alerts.push(m.subject); return 'sent'; } },
  };
  const app = express();
  app.use(express.json());
  app.use(createFlyerPublicRouter(deps));
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  const cards = await mem.store.cards(job.id);
  return { app, mem, job, cards, removed, alerts };
}

const drop = (app: express.Express, cardId: string, fields: Record<string, string>, photo: Buffer | null = jpeg) => {
  let r = request(app).post(`/api/flyer/${TOKEN}/cards/${cardId}/drop`);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return photo ? r.attach('photo', photo, 'flyer.jpg') : r;
};
const HERE = { lat: '32.9', lng: '-96.8', accuracy_m: '9', place_type: 'coffee_shop' };

describe('GET /api/flyer/:token', () => {
  it('shows the job, pickup, progress and cards, private and never cached', async () => {
    const { app } = await world();
    const res = await request(app).get(`/api/flyer/${TOKEN}`);
    expect(res.status).toBe(200);
    expect(TaskerViewResponse.safeParse(res.body).success).toBe(true);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.body).toMatchObject({ name: 'Test flyer job', status: 'open', pickup: { store: 'Print shop' }, progress: { verified: 0, skipped: 0, total: 3 } });
    expect(res.body.cards.map((c: { code: string }) => c.code)).toEqual(['c00001', 'c00002', 'c00003']);
  });

  it.each([
    ['an unknown token', 'B'.repeat(43)],
    ['a short token', 'abc'],
    ['a token with a bad character', `${'A'.repeat(42)}.`],
  ])('%s is a bare 404', async (_l, t) => {
    const { app } = await world();
    const res = await request(app).get(`/api/flyer/${t}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});

describe('POST /api/flyer/:token/cards/:cardId/drop', () => {
  it('verifies a drop with a photo and GPS in the area (201), stores the photo re-encoded, and writes the source area', async () => {
    const { app, cards, mem } = await world();
    const res = await drop(app, cards[0].card_id, HERE);
    expect(res.status).toBe(201);
    expect(DropReplyResponse.safeParse(res.body).success).toBe(true);
    expect(res.body).toMatchObject({ created: true, drop: { outcome: 'verified', place_type: 'coffee_shop', message: null }, progress: { verified: 1, total: 3 } });
    expect(mem.sources[0].area).toBe('coffee shop @ 32.90000,-96.80000');
    const ref = mem.drops[0].photo_ref as string;
    expect(ref).toMatch(/^flyer\/[0-9a-f]{32}\.jpg$/);
    expect(fs.existsSync(flyerPhotoPath(ref, dir))).toBe(true);
    expect(mem.sources[1].area).toBeNull();
  });

  it('a repeat save of the same card returns the first drop (200), creates nothing, and deletes the second upload', async () => {
    const { app, cards, mem, removed } = await world();
    const first = await drop(app, cards[0].card_id, HERE);
    const again = await drop(app, cards[0].card_id, { ...HERE, lat: '33.1' });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ created: false, drop: { outcome: 'verified' } });
    expect(again.body.drop).toEqual(first.body.drop);
    expect(mem.drops).toHaveLength(1);
    expect(removed).toHaveLength(1);
    expect(mem.sources[0].area).toBe('coffee shop @ 32.90000,-96.80000');
  });

  it('a concurrent double submit still leaves one drop', async () => {
    const { app, cards, mem } = await world();
    const [a, b] = await Promise.all([drop(app, cards[0].card_id, HERE), drop(app, cards[0].card_id, HERE)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(mem.drops).toHaveLength(1);
  });

  it('records a drop outside the area, or within 150 m of another, as rejected with a reason; the card stays open', async () => {
    const { app, cards, mem } = await world();
    await drop(app, cards[0].card_id, HERE);
    const close = await drop(app, cards[1].card_id, { ...HERE, lat: '32.9005' });
    expect(close.status).toBe(201);
    expect(close.body.drop).toMatchObject({ outcome: 'rejected', message: expect.stringMatching(/150 m/) });
    const far = await drop(app, cards[2].card_id, { ...HERE, lat: '29.76', lng: '-95.37' });
    expect(far.body.drop).toMatchObject({ outcome: 'rejected', message: 'This spot is outside the job area.' });
    expect(mem.drops.map((d) => d.reject_reason)).toEqual([null, 'too_close', 'outside_area']);
    expect(mem.sources[1].area).toBeNull();
    // A rejected card can be tried again at a better spot.
    const retry = await drop(app, cards[1].card_id, { ...HERE, lat: '32.95' });
    expect(retry.body).toMatchObject({ created: true, drop: { outcome: 'verified' }, progress: { verified: 2 } });
  });

  it.each([
    ['no photo', HERE, null],
    ['no GPS', { place_type: 'library' }, 'photo'],
    ['a latitude out of range', { ...HERE, lat: '91' }, 'photo'],
    ['an empty latitude (never read as 0)', { ...HERE, lat: '' }, 'photo'],
    ['an unknown place type', { ...HERE, place_type: 'casino' }, 'photo'],
    ['an extra field', { ...HERE, verified: 'true' }, 'photo'],
  ])('refuses %s with 400 and records nothing', async (_l, fields, photo) => {
    const { app, cards, mem } = await world();
    const res = await drop(app, cards[0].card_id, fields as Record<string, string>, photo ? jpeg : null);
    expect(res.status).toBe(400);
    expect(mem.drops).toHaveLength(0);
  });

  it('refuses a file that is not a photo with 415', async () => {
    const { app, cards, mem } = await world();
    const res = await drop(app, cards[0].card_id, HERE, Buffer.from('%PDF-1.4 not a photo'));
    expect(res.status).toBe(415);
    expect(mem.drops).toHaveLength(0);
  });

  it('refuses a photo over 8 MB with 413 and leaves no temp file', async () => {
    const { app, cards, mem } = await world();
    const before = fs.existsSync(FLYER_UPLOAD_TMP_DIR) ? fs.readdirSync(FLYER_UPLOAD_TMP_DIR).length : 0;
    const res = await drop(app, cards[0].card_id, HERE, Buffer.concat([jpeg, Buffer.alloc(FLYER_PHOTO_MAX_BYTES + 1 - jpeg.length)]));
    expect(res.status).toBe(413);
    expect(mem.drops).toHaveLength(0);
    expect(fs.existsSync(FLYER_UPLOAD_TMP_DIR) ? fs.readdirSync(FLYER_UPLOAD_TMP_DIR).length : 0).toBe(before);
  });

  it('a card that is not in this job, or a malformed card id, is a bare 404', async () => {
    const { app, mem } = await world();
    expect((await drop(app, '0f1e0000-0000-4000-8000-00000000ffff', HERE)).status).toBe(404);
    expect((await drop(app, 'not-a-uuid', HERE)).status).toBe(404);
    expect(mem.drops).toHaveLength(0);
  });

  it('a paid job takes no new drops (409)', async () => {
    const { app, cards, mem, job } = await world();
    await mem.store.markPaid(job.id);
    expect((await drop(app, cards[0].card_id, HERE)).status).toBe(409);
    expect(mem.drops).toHaveLength(0);
  });
});

describe('POST /api/flyer/:token/cards/:cardId/skip', () => {
  it('records a refusal with its reason once; the job turns complete when every card is resolved', async () => {
    const { app, cards, mem, job } = await world();
    const s = await request(app).post(`/api/flyer/${TOKEN}/cards/${cards[0].card_id}/skip`).send({ reason: 'Manager said no' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ created: true, drop: { outcome: 'skipped' }, progress: { skipped: 1 } });
    expect((await request(app).post(`/api/flyer/${TOKEN}/cards/${cards[0].card_id}/skip`).send({})).status).toBe(200);
    expect(mem.drops).toHaveLength(1);
    expect(mem.drops[0].skip_reason).toBe('Manager said no');
    await drop(app, cards[1].card_id, HERE);
    await drop(app, cards[2].card_id, { ...HERE, lat: '33.0' });
    expect((await mem.store.getJob(job.id))?.status).toBe('complete');
  });

  it('refuses a reason over 200 characters (400) and an unknown token (404)', async () => {
    const { app, cards } = await world();
    expect((await request(app).post(`/api/flyer/${TOKEN}/cards/${cards[0].card_id}/skip`).send({ reason: 'x'.repeat(201) })).status).toBe(400);
    expect((await request(app).post(`/api/flyer/${'C'.repeat(43)}/cards/${cards[0].card_id}/skip`).send({})).status).toBe(404);
  });
});

describe('the finished alert (FJ2)', () => {
  const skip = (app: express.Express, cardId: string) => request(app).post(`/api/flyer/${TOKEN}/cards/${cardId}/skip`).send({});
  it('stays quiet until every card is resolved, then says ready for payment', async () => {
    const { app, cards, alerts } = await world();
    await drop(app, cards[0].card_id, HERE);
    await drop(app, cards[1].card_id, { ...HERE, lat: '32.95' });
    expect(alerts).toEqual([]);
    await drop(app, cards[2].card_id, { ...HERE, lat: '29.7' });
    expect(alerts).toEqual([]);
    await drop(app, cards[2].card_id, { ...HERE, lat: '33.0' });
    expect(alerts).toEqual(['Ready for payment: Test flyer job']);
  });
  it('a job that ends with refusals says how many were not placed', async () => {
    const { app, cards, alerts } = await world();
    await drop(app, cards[0].card_id, HERE);
    await skip(app, cards[1].card_id);
    await skip(app, cards[2].card_id);
    expect(alerts).toEqual(['Flyer job finished, 2 not placed: Test flyer job']);
  });
});
