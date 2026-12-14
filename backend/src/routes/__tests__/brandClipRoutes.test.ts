/**
 * BE5.3 clip routes: the HTTP contract of makeClipsRouter (in-memory store, fake AI, no DB, no network), and that
 * both real mounts carry the clip routes behind their sign-in.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['t', 'secret', 'be53'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { makeClipsRouter } from '../brandContentClipsRouter';
import type { QueueAccess } from '../brandContentQueueRouter';
import { brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';
import type { ClipDeps } from '../../services/brandContent/clipSuggest';
import { clipDeps, clipProgram, memoryClipStore } from '../../services/brandContent/__tests__/fixtures/clipFakes';
import { BRAND, MP4_VIDEO, OTHER_VIDEO } from '../../services/brandContent/__tests__/fixtures/transcriptFakes';

const BASE = '/api/test/videos';
const pass = (_req: Request, _res: Response, next: NextFunction) => next();
const approverOnly: QueueAccess = { async actorFor(req) { return req.headers['x-who'] === 'ali' ? { adminId: 'a1', email: 'ali@example.test' } : null; } };

function setup(over: Partial<ClipDeps> = {}, fields: Record<string, unknown> = {}) {
  const store = memoryClipStore();
  const d = clipDeps(store, over);
  const a = express();
  a.use(express.json());
  a.use(makeClipsRouter(BASE, pass, approverOnly, 'admin', () => d, async (b) => (b === BRAND ? clipProgram(fields) : null)));
  return { a, store, d };
}
const as = (r: request.Test) => r.set('x-who', 'ali');
const suggest = (a: express.Express) => as(request(a).post(`${BASE}/${MP4_VIDEO}/clips?brandId=${BRAND}`));

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('makeClipsRouter', () => {
  it('suggest: 201 with the clips, again 200 already with no second AI call; GET lists them', async () => {
    const { a, d } = setup();
    const first = await suggest(a);
    expect(first.status).toBe(201);
    expect(first.body.clips).toHaveLength(3);
    expect(first.body.clips[0]).toMatchObject({ status: 'suggested', confidence: 'lower', media: 'needs_media', spec: null });
    const again = await suggest(a);
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    expect(d.aiCalls).toBe(1);
    const list = await as(request(a).get(`${BASE}/${MP4_VIDEO}/clips?brandId=${BRAND}`));
    expect(list.status).toBe(200);
    expect(list.body.clips).toHaveLength(3);
  });

  it('accept: 201 with the derived asset and the spec, again 200 already; dismiss; adjust', async () => {
    const { a, store } = setup();
    const { clips } = (await suggest(a)).body;
    const acc = await as(request(a).post(`${BASE}/clips/${clips[0].id}/accept?brandId=${BRAND}`));
    expect(acc.status).toBe(201);
    expect(acc.body.clip).toMatchObject({ status: 'accepted', produce_status: 'spec_only', media: 'needs_media', spec: { duration_s: 50 } });
    expect(acc.body.clip.derived_asset_id).toEqual(expect.any(String));
    const again = await as(request(a).post(`${BASE}/clips/${clips[0].id}/accept?brandId=${BRAND}`));
    expect(again.status).toBe(200);
    expect(store.derived.size).toBe(1);
    expect((await as(request(a).post(`${BASE}/clips/${clips[1].id}/dismiss?brandId=${BRAND}`))).body.clip.status).toBe('dismissed');
    const adj = await as(request(a).post(`${BASE}/clips/${clips[2].id}/adjust?brandId=${BRAND}`).send({ start_ms: 500_000, end_ms: 560_000 }));
    expect(adj.status).toBe(200);
    expect(adj.body.clip).toMatchObject({ start_ms: 500_000, end_ms: 560_000 });
  });

  it('409s: no finished transcript, a decided clip; 400 an adjust out of bounds; 502 the AI down', async () => {
    const { a } = setup();
    const { clips } = (await suggest(a)).body;
    await as(request(a).post(`${BASE}/clips/${clips[0].id}/dismiss?brandId=${BRAND}`));
    expect((await as(request(a).post(`${BASE}/clips/${clips[0].id}/accept?brandId=${BRAND}`))).body.error_class).toBe('ClipAlreadyDecided');
    const out = await as(request(a).post(`${BASE}/clips/${clips[1].id}/adjust?brandId=${BRAND}`).send({ start_ms: 0, end_ms: 10_000 }));
    expect(out.status).toBe(400);
    const noTranscript = makeClipsRouter(BASE, pass, approverOnly, 'admin', () => clipDeps(memoryClipStore(), { transcriptRows: new Map() }), async () => clipProgram());
    const b = express();
    b.use(express.json());
    b.use(noTranscript);
    expect((await suggest(b)).status).toBe(409);
    const down = setup({ ai: async () => { throw new Error('upstream'); } });
    const res = await suggest(down.a);
    expect(res.status).toBe(502);
    expect(res.body.error_class).toBe('UpstreamUnavailable');
    expect(down.store.rows.size).toBe(0);
  });

  it('bad input is 400; not the approver is 403; no program or another brand\'s video is 404; nothing is written', async () => {
    const { a, store, d } = setup();
    expect((await as(request(a).post(`${BASE}/not-a-uuid/clips?brandId=${BRAND}`))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/${MP4_VIDEO}/clips?brandId=nope`))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/clips/${MP4_VIDEO}/adjust?brandId=${BRAND}`).send({ start_ms: 'a' }))).status).toBe(400);
    expect((await request(a).post(`${BASE}/${MP4_VIDEO}/clips?brandId=${BRAND}`)).status).toBe(403);
    expect((await as(request(a).post(`${BASE}/${MP4_VIDEO}/clips?brandId=${OTHER_VIDEO}`))).status).toBe(404);
    expect((await as(request(a).post(`${BASE}/${OTHER_VIDEO}/clips?brandId=${BRAND}`))).status).toBe(404);
    expect(store.rows.size).toBe(0);
    expect(d.aiCalls).toBe(0);
  });

  it('a store failure is a 500 with nothing leaked', async () => {
    const { a, store } = setup();
    store.listBySource = async () => { throw new Error('connection refused at 10.0.0.5:5432'); };
    const res = await suggest(a);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/10\.0\.0\.5|connection refused/);
  });
});

describe('real mounts', () => {
  it.each([
    ['admin', () => brandContentQueueRoutes(), '/api/admin/marketing/brand-content/videos'],
    ['board', () => boardBrandEngineRoutes(), '/api/board/brand-engine/videos'],
  ])('%s carries the clip routes behind its sign-in (401/403 without a session)', async (_n, make, path) => {
    const a = express();
    a.use(express.json());
    a.use(make());
    expect([401, 403]).toContain((await request(a).get(`${path}/${MP4_VIDEO}/clips?brandId=${BRAND}`)).status);
    expect([401, 403]).toContain((await request(a).post(`${path}/${MP4_VIDEO}/clips?brandId=${BRAND}`)).status);
    expect([401, 403]).toContain((await request(a).post(`${path}/clips/${MP4_VIDEO}/accept?brandId=${BRAND}`)).status);
  });
});
