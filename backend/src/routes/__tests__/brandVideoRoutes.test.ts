/**
 * BE5.1 video routes: the HTTP contract of makeVideosRouter (in-memory store, no DB, no network), and that
 * both real mounts (admin queue router, board router) carry /videos behind their sign-in.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['v', 'secret', 'be51'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { makeVideosRouter } from '../brandContentVideosRouter';
import type { QueueAccess } from '../brandContentQueueRouter';
import { brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';
import { BRAND, program } from '../../services/brandContent/__tests__/fixtures/ideaFakes';
import { memoryVideoStore } from '../../services/brandContent/__tests__/fixtures/videoFakes';
import type { VideoStore } from '../../services/brandContent/videoLibrary';

const BASE = '/api/test/videos';
const pass = (_req: Request, _res: Response, next: NextFunction) => next();
const approverOnly: QueueAccess = { async actorFor(req) { return req.headers['x-who'] === 'ali' ? { adminId: 'a1', email: 'ali@example.test' } : null; } };
const links = Array.from({ length: 10 }, (_, i) => `https://youtu.be/clip${i}`);

function app(store: VideoStore, programFor = async (b: string) => (b === BRAND ? program() : null)) {
  const a = express();
  a.use(express.json());
  a.use(makeVideosRouter(BASE, pass, approverOnly, 'admin', () => store, programFor, () => '2026-12-14'));
  return a;
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('makeVideosRouter', () => {
  it('add a link: 201, then in GET; the same link again is 200 already=true', async () => {
    const m = memoryVideoStore();
    const a = app(m.store);
    const post = await request(a).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ url: links[0], title: 'Month-end in 3 days', problem: 'close' });
    expect(post.status).toBe(201);
    expect(post.body).toMatchObject({ already: false, video: { title: 'Month-end in 3 days', source: 'youtu.be', problem: ['close'] } });
    const again = await request(a).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ url: links[0] });
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    const list = await request(a).get(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali');
    expect(list.status).toBe(200);
    expect(list.body.videos).toHaveLength(1);
    expect(m.rows).toHaveLength(1);
  });

  it('bulk: 10 links create 10, the same 10 again create 0 (acceptance)', async () => {
    const m = memoryVideoStore();
    const a = app(m.store);
    const first = await request(a).post(`${BASE}/bulk?brandId=${BRAND}`).set('x-who', 'ali').send({ links: links.join('\n'), audience: 'CFO' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: 10, already: 0, invalid: [] });
    const second = await request(a).post(`${BASE}/bulk?brandId=${BRAND}`).set('x-who', 'ali').send({ links });
    expect(second.body).toMatchObject({ created: 0, already: 10 });
    expect(m.rows).toHaveLength(10);
  });

  it('a bad URL on its own is a 400 with the reason; inside a bulk paste it is listed and the rest go in', async () => {
    const m = memoryVideoStore();
    const one = await request(app(m.store)).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ url: 'not a link' });
    expect(one.status).toBe(400);
    expect(one.body.error_class).toBe('LinkMalformed');
    const bulk = await request(app(m.store)).post(`${BASE}/bulk?brandId=${BRAND}`).set('x-who', 'ali').send({ links: [links[0], 'nope'] });
    expect(bulk.body.created).toBe(1);
    expect(bulk.body.invalid[0]).toMatchObject({ line: 2, url: 'nope' });
  });

  it('tags: re-tags a video; an unknown id is a 404', async () => {
    const m = memoryVideoStore();
    const file = m.seed({ brand_id: BRAND });
    const res = await request(app(m.store)).post(`${BASE}/${file.id}/tags?brandId=${BRAND}`).set('x-who', 'ali').send({ audience: 'COO', session: '2026-12-14' });
    expect(res.status).toBe(200);
    expect(res.body.video).toMatchObject({ audience: ['coo'], session: ['2026-12-14'], source: 'upload', duration_ms: 61000 });
    const missing = await request(app(m.store)).post(`${BASE}/0b7c6d1e-0000-4000-8000-000000000000/tags?brandId=${BRAND}`).set('x-who', 'ali').send({ audience: 'x' });
    expect(missing.status).toBe(404);
  });

  it('recordings: links the last 12 weeks by default and is idempotent', async () => {
    const m = memoryVideoStore({ recordings: [
      { session_id: 's1', title: 'Week 8', session_date: '2026-12-07', recording_url: 'https://zoom.test/r/1' },
      { session_id: 's0', title: 'Too old', session_date: '2026-09-07', recording_url: 'https://zoom.test/r/0' },
    ] });
    const a = app(m.store);
    const first = await request(a).post(`${BASE}/recordings?brandId=${BRAND}`).set('x-who', 'ali').send({});
    expect(first.body).toEqual({ created: 1, already: 0, skipped: 0 });
    const wide = await request(a).post(`${BASE}/recordings?brandId=${BRAND}`).set('x-who', 'ali').send({ weeks: 52 });
    expect(wide.body).toEqual({ created: 1, already: 1, skipped: 0 });
  });

  it('not the approver: 403 and nothing written; no program: 404', async () => {
    const m = memoryVideoStore();
    const res = await request(app(m.store)).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'someone').send({ url: links[0] });
    expect(res.status).toBe(403);
    expect(m.rows).toHaveLength(0);
    const none = await request(app(m.store)).get(`${BASE}?brandId=22222222-2222-4222-8222-222222222222`).set('x-who', 'ali');
    expect(none.status).toBe(404);
  });

  it.each([
    ['a bad brandId', `${BASE}?brandId=nope`, { url: 'https://x.test' }],
    ['no url', `${BASE}?brandId=${BRAND}`, {}],
    ['an unknown field', `${BASE}?brandId=${BRAND}`, { url: 'https://x.test', extra: 1 }],
    ['a facet over 31 characters', `${BASE}?brandId=${BRAND}`, { url: 'https://x.test', problem: 'x'.repeat(32) }],
    ['bulk with too many links', `${BASE}/bulk?brandId=${BRAND}`, { links: Array.from({ length: 201 }, (_, i) => `https://x.test/${i}`) }],
    ['recordings weeks 0', `${BASE}/recordings?brandId=${BRAND}`, { weeks: 0 }],
  ])('400 for %s', async (_n, url, body) => {
    const res = await request(app(memoryVideoStore().store)).post(url).set('x-who', 'ali').send(body);
    expect(res.status).toBe(400);
  });

  it('a store failure is a 500 with nothing leaked', async () => {
    const m = memoryVideoStore();
    m.store.list = async () => { throw new Error('password=hunter2 connection reset'); };
    const res = await request(app(m.store)).get(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|connection reset/);
  });
});

describe('real mounts', () => {
  it.each([
    ['admin', () => brandContentQueueRoutes(), '/api/admin/marketing/brand-content/videos'],
    ['board', () => boardBrandEngineRoutes(), '/api/board/brand-engine/videos'],
  ])('%s carries /videos behind its sign-in (401/403 without a session)', async (_n, make, path) => {
    const a = express();
    a.use(express.json());
    a.use(make());
    const res = await request(a).get(`${path}?brandId=${BRAND}`);
    expect([401, 403]).toContain(res.status);
  });
});
