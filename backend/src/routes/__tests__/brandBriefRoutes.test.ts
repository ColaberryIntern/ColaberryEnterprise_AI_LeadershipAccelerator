/**
 * BE6.1 brief routes: the HTTP contract of makeBriefsRouter (in-memory store, no DB, no network), and that both real
 * mounts carry the brief routes behind their sign-in.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['t', 'secret', 'be61'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { makeBriefsRouter } from '../brandContentBriefsRouter';
import type { QueueAccess } from '../brandContentQueueRouter';
import { brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';
import { runVideoBriefs } from '../../services/brandContent/videoBriefs';
import { scriptHash } from '../../services/brandContent/videoBriefBuild';
import { BRAND, SHORT_C, clipSource, memoryBriefStore, seedProgram, slotKeyOf } from '../../services/brandContent/__tests__/fixtures/briefFakes';

const BASE = '/api/test/briefs';
const pass = (_req: Request, _res: Response, next: NextFunction) => next();
const approverOnly: QueueAccess = { async actorFor(req) { return req.headers['x-who'] === 'ali' ? { adminId: 'a1', email: 'ali@example.test' } : null; } };
const FRIDAY = new Date('2026-12-11T21:00:00Z');

async function setup() {
  const store = memoryBriefStore();
  store.sources.set(slotKeyOf('2026-12-15', 'pm'), clipSource('slot-tue', 'Invoices pile up before month end'));
  store.shortCRef = { ...SHORT_C, session_date: '2026-12-14' };
  await runVideoBriefs('weekly', { now: () => FRIDAY, programs: async () => [seedProgram()], store, log: () => undefined });
  const a = express();
  a.use(express.json());
  a.use(makeBriefsRouter(BASE, pass, approverOnly, 'board', store, async (b) => (b === BRAND ? seedProgram() : null), () => FRIDAY));
  return { a, store };
}
const as = (r: request.Test) => r.set('x-who', 'ali');

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('makeBriefsRouter', () => {
  it('GET lists the week\'s briefs; approve-script with the hash read releases it; again is already', async () => {
    const { a } = await setup();
    const list = await as(request(a).get(`${BASE}?brandId=${BRAND}&week=2026-12-16`));
    expect(list.status).toBe(200);
    expect(list.body.week_start).toBe('2026-12-14');
    expect(list.body.briefs.map((b: { series_key: string; status: string }) => `${b.series_key}:${b.status}`)).toEqual(['build_clips:ready', 'this_week_in_ai:waiting_on_ali']);
    const avatar = list.body.briefs[1];
    const ok = await as(request(a).post(`${BASE}/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ already: false, brief: { status: 'ready', script_approved: true } });
    const again = await as(request(a).post(`${BASE}/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }));
    expect(again.body.already).toBe(true);
  });

  it('GET carries the week\'s video mix check (BE6.4): one real-host and one avatar video is inside the rules', async () => {
    const { a, store } = await setup();
    const list = await as(request(a).get(`${BASE}?brandId=${BRAND}&week=2026-12-16`));
    expect(list.body.mix).toEqual({ ok: true, videos: 2, real: 1, avatar: 1, avatar_share: 0.5, flags: [] });
    for (const b of store.rows.values()) if (b.host === 'real') b.status = 'cancelled';
    const flagged = await as(request(a).get(`${BASE}?brandId=${BRAND}&week=2026-12-16`));
    expect(flagged.body.mix.flags.map((f: { rule: string }) => f.rule)).toEqual(['no_real_host', 'avatar_share']);
  });

  it('edit after approval: 200 invalidated, the brief waits on Ali again; the old hash is then 409 StaleScript', async () => {
    const { a } = await setup();
    const avatar = (await as(request(a).get(`${BASE}?brandId=${BRAND}&week=2026-12-14`))).body.briefs[1];
    await as(request(a).post(`${BASE}/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }));
    const edit = await as(request(a).post(`${BASE}/${avatar.id}/script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash, script: 'A shorter script.' }));
    expect(edit.status).toBe(200);
    expect(edit.body).toMatchObject({ invalidated: true, brief: { status: 'waiting_on_ali', script_approved: false, script_hash: scriptHash('A shorter script.') } });
    const stale = await as(request(a).post(`${BASE}/${avatar.id}/approve-script?brandId=${BRAND}`).send({ script_hash: avatar.script_hash }));
    expect(stale.status).toBe(409);
    expect(stale.body.error_class).toBe('StaleScript');
  });

  it('403 for anyone but the approver, 404 for a brand without a program or an unknown brief, 400 for bad input', async () => {
    const { a } = await setup();
    const h = scriptHash('x');
    expect((await request(a).get(`${BASE}?brandId=${BRAND}`)).status).toBe(403);
    expect((await request(a).post(`${BASE}/00000000-0000-4000-8000-000000000001/approve-script?brandId=${BRAND}`).send({ script_hash: h })).status).toBe(403);
    expect((await as(request(a).get(`${BASE}?brandId=77777777-7777-4777-8777-777777777777`))).status).toBe(404);
    expect((await as(request(a).post(`${BASE}/00000000-0000-4000-8000-000000000999/approve-script?brandId=${BRAND}`).send({ script_hash: h }))).status).toBe(404);
    expect((await as(request(a).get(`${BASE}?brandId=nope`))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/not-a-uuid/approve-script?brandId=${BRAND}`).send({ script_hash: h }))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/00000000-0000-4000-8000-000000000001/approve-script?brandId=${BRAND}`).send({ script_hash: 'short' }))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/00000000-0000-4000-8000-000000000001/script?brandId=${BRAND}`).send({ script_hash: h, script: '' }))).status).toBe(400);
    expect((await as(request(a).post(`${BASE}/00000000-0000-4000-8000-000000000001/script?brandId=${BRAND}`).send({ script_hash: h, script: 'x'.repeat(6001) }))).status).toBe(400);
  });

  it('a store failure is a logged 500 with nothing leaked', async () => {
    const { a, store } = await setup();
    store.list = async () => { throw Object.assign(new Error('password=hunter2 connection refused'), { name: 'SequelizeConnectionError' }); };
    const res = await as(request(a).get(`${BASE}?brandId=${BRAND}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('both real mounts carry the brief routes behind sign-in', () => {
  it('admin and board answer 401 without a session', async () => {
    const admin = express();
    admin.use(express.json());
    admin.use(brandContentQueueRoutes());
    expect((await request(admin).get(`/api/admin/marketing/brand-content/briefs?brandId=${BRAND}`)).status).toBe(401);
    const board = express();
    board.use(express.json());
    board.use(boardBrandEngineRoutes());
    expect((await request(board).get(`/api/board/brand-engine/briefs?brandId=${BRAND}`)).status).toBe(401);
  });
});
