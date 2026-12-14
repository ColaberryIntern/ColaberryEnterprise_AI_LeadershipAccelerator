/**
 * BE5.2 transcript routes: the HTTP contract of makeTranscriptsRouter (in-memory store, fake providers, no DB,
 * no network), and that both real mounts carry the transcript routes behind their sign-in.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['t', 'secret', 'be52'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { makeTranscriptsRouter } from '../brandContentTranscriptsRouter';
import type { QueueAccess } from '../brandContentQueueRouter';
import { brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';
import { runTranscripts, type TranscriptDeps } from '../../services/brandContent/mediaTranscripts';
import {
  BRAND, LINK_VIDEO, MP4_VIDEO, OTHER_VIDEO, deps as fakeDeps, memoryTranscriptStore, program,
} from '../../services/brandContent/__tests__/fixtures/transcriptFakes';

const BASE = '/api/test/videos';
const pass = (_req: Request, _res: Response, next: NextFunction) => next();
const approverOnly: QueueAccess = { async actorFor(req) { return req.headers['x-who'] === 'ali' ? { adminId: 'a1', email: 'ali@example.test' } : null; } };

let clock = new Date('2026-12-08T12:00:00Z');
const tick = () => { clock = new Date(clock.getTime() + 1000); return clock; };

function setup(over: Partial<TranscriptDeps> = {}) {
  const store = memoryTranscriptStore({ clock: tick });
  const d = fakeDeps(store, { now: tick, ...over });
  const a = express();
  a.use(express.json());
  a.use(makeTranscriptsRouter(BASE, pass, approverOnly, 'admin', () => d, async (b) => (b === BRAND ? program() : null)));
  return { a, store, d };
}
const as = (r: request.Test) => r.set('x-who', 'ali');

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('makeTranscriptsRouter', () => {
  it('request: 202 queued, again 200 already; nothing is transcribed inside the request', async () => {
    const whisper = jest.fn();
    const { a, store } = setup({ whisper });
    const first = await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    expect(first.status).toBe(202);
    expect(first.body).toMatchObject({ already: false, transcript: { video_id: MP4_VIDEO, provider: 'whisper', status: 'queued', segments: [] } });
    const again = await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
    expect(whisper).not.toHaveBeenCalled();
    expect(store.rows.size).toBe(1);
  });

  it('after the cron: GET returns the stored segments and the list shows it done', async () => {
    const { a, d } = setup();
    await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    await runTranscripts(d);
    const got = await as(request(a).get(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    expect(got.status).toBe(200);
    expect(got.body.transcript).toMatchObject({ status: 'done', text: 'Hello there.\nSplit the work.' });
    expect(got.body.transcript.segments).toHaveLength(2);
    const list = await as(request(a).get(`${BASE}/transcripts?brandId=${BRAND}`));
    expect(list.body.transcripts).toEqual([expect.objectContaining({ video_id: MP4_VIDEO, status: 'done', can_retry: false })]);
  });

  it('GET for a video with no transcript is { transcript: null }', async () => {
    const { a } = setup();
    const got = await as(request(a).get(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    expect(got.status).toBe(200);
    expect(got.body).toEqual({ transcript: null });
  });

  it('retry: a failed transcript is re-queued (202); a plain link is 409 NotTranscribable; no row is 404', async () => {
    const { a, d } = setup({ whisper: async () => { throw Object.assign(new Error('x'), { status: 503 }); } });
    await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    await runTranscripts(d);
    const retry = await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript/retry?brandId=${BRAND}`));
    expect(retry.status).toBe(202);
    expect(retry.body.transcript).toMatchObject({ status: 'queued' });
    await as(request(a).post(`${BASE}/${LINK_VIDEO}/transcript?brandId=${BRAND}`));
    const link = await as(request(a).post(`${BASE}/${LINK_VIDEO}/transcript/retry?brandId=${BRAND}`));
    expect(link.status).toBe(409);
    expect(link.body.error_class).toBe('NotTranscribable');
    const none = await as(request(a).post(`${BASE}/${OTHER_VIDEO}/transcript/retry?brandId=${BRAND}`));
    expect(none.status).toBe(404);
  });

  it('bad input is 400; not the approver is 403; no program is 404; nothing is written', async () => {
    const { a, store } = setup();
    expect((await as(request(a).post(`${BASE}/not-a-uuid/transcript?brandId=${BRAND}`))).status).toBe(400);
    expect((await as(request(a).get(`${BASE}/transcripts?brandId=nope`))).status).toBe(400);
    expect((await request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`)).status).toBe(403);
    expect((await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=99999999-0000-4000-8000-000000000000`))).status).toBe(404);
    expect((await as(request(a).post(`${BASE}/${OTHER_VIDEO}/transcript?brandId=${BRAND}`))).status).toBe(404);
    expect(store.rows.size).toBe(0);
  });

  it('a store failure is a 500 with nothing leaked', async () => {
    const { a, store } = setup();
    store.get = async () => { throw new Error('connection refused at 10.0.0.5:5432'); };
    const res = await as(request(a).post(`${BASE}/${MP4_VIDEO}/transcript?brandId=${BRAND}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/10\.0\.0\.5|connection refused/);
  });
});

describe('real mounts', () => {
  it.each([
    ['admin', () => brandContentQueueRoutes(), '/api/admin/marketing/brand-content/videos'],
    ['board', () => boardBrandEngineRoutes(), '/api/board/brand-engine/videos'],
  ])('%s carries the transcript routes behind its sign-in (401/403 without a session)', async (_n, make, path) => {
    const a = express();
    a.use(express.json());
    a.use(make());
    expect([401, 403]).toContain((await request(a).get(`${path}/transcripts?brandId=${BRAND}`)).status);
    expect([401, 403]).toContain((await request(a).post(`${path}/${MP4_VIDEO}/transcript?brandId=${BRAND}`)).status);
  });
});
