/**
 * BE3.1 ideas routes: the HTTP contract of makeIdeasRouter (in-memory stores, no DB, no network),
 * and that both real mounts (admin queue router, board router) carry /ideas behind their sign-in.
 */
jest.mock('../../config/env', () => ({ env: { jwtSecret: ['i', 'secret', 'be31'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { makeIdeasRouter, VOICE_MAX_BYTES } from '../brandContentIdeasRouter';
import type { QueueAccess } from '../brandContentQueueRouter';
import { brandContentQueueRoutes } from '../admin/brandContentQueueRoutes';
import { boardBrandEngineRoutes } from '../board/boardBrandEngineRoutes';
import { BRAND, harness, program, type Harness } from '../../services/brandContent/__tests__/fixtures/ideaFakes';

const BASE = '/api/test/ideas';
const pass = (_req: Request, _res: Response, next: NextFunction) => next();
const approverOnly: QueueAccess = { async actorFor(req) { return req.headers['x-who'] === 'ali' ? { adminId: 'a1', email: 'ali@example.test' } : null; } };

function app(h: Harness, programFor = async (b: string) => (b === BRAND ? program() : null)) {
  const a = express();
  a.use(express.json());
  a.use(makeIdeasRouter(BASE, pass, approverOnly, 'admin', () => h.deps, programFor));
  return a;
}

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => undefined); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('makeIdeasRouter', () => {
  it('a typed idea answers 201 and is in the next GET, inside 2 s', async () => {
    const h = harness();
    const a = app(h);
    const started = Date.now();
    const post = await request(a).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ text: 'Draw the third box first', capture_id: randomUUID() });
    expect(post.status).toBe(201);
    expect(post.body).toMatchObject({ already: false, idea: { title: 'Draw the third box first', state: 'new', source: 'typed' } });
    const list = await request(a).get(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(list.status).toBe(200);
    expect(list.body.ideas.map((i: { id: string }) => i.id)).toEqual([post.body.idea.id]);
  });

  it('a repeated capture answers 200 with already=true', async () => {
    const h = harness();
    const id = randomUUID();
    await request(app(h)).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ text: 'x', capture_id: id });
    const again = await request(app(h)).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ text: 'x', capture_id: id });
    expect(again.status).toBe(200);
    expect(again.body.already).toBe(true);
  });

  it('not the approver: 403, and nothing is written', async () => {
    const h = harness();
    const res = await request(app(h)).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'someone').send({ text: 'sneaky' });
    expect(res.status).toBe(403);
    expect(h.ideas.rows).toHaveLength(0);
  });

  it.each([
    ['a bad brandId', `${BASE}?brandId=nope`, { text: 'x' }],
    ['no text', `${BASE}?brandId=${BRAND}`, { text: '' }],
    ['text over 3000 characters', `${BASE}?brandId=${BRAND}`, { text: 'x'.repeat(3001) }],
    ['an unknown field', `${BASE}?brandId=${BRAND}`, { text: 'x', extra: 1 }],
    ['a capture_id that is not a UUID', `${BASE}?brandId=${BRAND}`, { text: 'x', capture_id: '1' }],
  ])('400 for %s', async (_n, url, body) => {
    const res = await request(app(harness())).post(url).set('x-who', 'ali').send(body);
    expect(res.status).toBe(400);
  });

  it('404 NoProgram for a brand with no program', async () => {
    const res = await request(app(harness())).get(`${BASE}?brandId=${randomUUID()}`).set('x-who', 'ali');
    expect(res.status).toBe(404);
    expect(res.body.error_class).toBe('NoProgram');
  });

  it('a voice note uploads, transcribes and answers 201', async () => {
    const h = harness();
    const res = await request(app(h)).post(`${BASE}/voice?brandId=${BRAND}`).set('x-who', 'ali')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'note.webm', contentType: 'audio/webm;codecs=opus' });
    expect(res.status).toBe(201);
    expect(res.body.idea).toMatchObject({ source: 'voice', body: 'Split the intake form first', transcription: { status: 'done' } });
  });

  it('415 for a file that is not audio, 400 for no file', async () => {
    const h = harness();
    const pdf = await request(app(h)).post(`${BASE}/voice?brandId=${BRAND}`).set('x-who', 'ali')
      .attach('audio', Buffer.from('%PDF'), { filename: 'x.pdf', contentType: 'application/pdf' });
    expect(pdf.status).toBe(415);
    const none = await request(app(h)).post(`${BASE}/voice?brandId=${BRAND}`).set('x-who', 'ali').field('capture_id', randomUUID());
    expect(none.status).toBe(400);
    expect(h.ideas.rows).toHaveLength(0);
  });

  it('413 for a note over 25 MB', async () => {
    const res = await request(app(harness())).post(`${BASE}/voice?brandId=${BRAND}`).set('x-who', 'ali')
      .attach('audio', Buffer.alloc(VOICE_MAX_BYTES + 1), { filename: 'big.webm', contentType: 'audio/webm' });
    expect(res.status).toBe(413);
  });

  it('dismiss then retry: dismiss answers already on the second call; retry on a typed idea is 409', async () => {
    const h = harness();
    const a = app(h);
    const made = await request(a).post(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali').send({ text: 'drop me' });
    const d1 = await request(a).post(`${BASE}/${made.body.idea.id}/dismiss?brandId=${BRAND}`).set('x-who', 'ali').send({});
    const d2 = await request(a).post(`${BASE}/${made.body.idea.id}/dismiss?brandId=${BRAND}`).set('x-who', 'ali').send({});
    expect([d1.status, d1.body.already, d2.status, d2.body.already]).toEqual([200, false, 200, true]);
    expect((await request(a).get(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali')).body.ideas).toEqual([]);
    const r = await request(a).post(`${BASE}/${made.body.idea.id}/retry?brandId=${BRAND}`).set('x-who', 'ali').send({});
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('NothingToRetry');
  });

  it('400 for an idea id that is not a UUID; 500 leaks nothing when the store throws', async () => {
    const h = harness();
    expect((await request(app(h)).post(`${BASE}/abc/dismiss?brandId=${BRAND}`).set('x-who', 'ali').send({})).status).toBe(400);
    h.deps.ideas.list = async () => { throw new Error('password=hunter2 connection refused'); };
    const res = await request(app(h)).get(`${BASE}?brandId=${BRAND}`).set('x-who', 'ali');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('POST /shipped (BE3.2)', () => {
  it('marks shipped work: 201, then 200 already for the same work; 403 for anyone else; 400 for a bad body', async () => {
    const h = harness();
    const a = app(h);
    const body = { ref: 'https://github.com/org/repo/pull/12', description: 'Cut intake from 11 steps to 4' };
    const first = await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'ali').send(body);
    const again = await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'ali').send(body);
    expect([first.status, again.status, again.body.already]).toEqual([201, 200, true]);
    expect(first.body.idea).toMatchObject({ source: 'shipped_work', note: false });
    expect((await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'someone').send(body)).status).toBe(403);
    expect((await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'ali').send({ ref: 'x' })).status).toBe(400);
    expect((await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'ali').send({ ...body, description: 'x'.repeat(201) })).status).toBe(400);
    expect((await request(a).post(`${BASE}/shipped?brandId=${BRAND}`).set('x-who', 'ali').send({ ...body, ref: 'http://insecure.example' })).status).toBe(400);
    expect(h.ideas.rows).toHaveLength(1);
  });
});

describe('the real mounts', () => {
  it('admin: /api/admin/marketing/brand-content/ideas needs an admin sign-in (401)', async () => {
    const a = express();
    a.use(express.json());
    a.use(brandContentQueueRoutes());
    expect((await request(a).get(`/api/admin/marketing/brand-content/ideas?brandId=${BRAND}`)).status).toBe(401);
    expect((await request(a).post(`/api/admin/marketing/brand-content/ideas?brandId=${BRAND}`).send({ text: 'x' })).status).toBe(401);
  });

  it('board: /api/board/brand-engine/ideas needs a board identity (401)', async () => {
    const a = express();
    a.use(express.json());
    a.use(boardBrandEngineRoutes({ actorFor: async () => null }, async () => []));
    expect((await request(a).get(`/api/board/brand-engine/ideas?brandId=${BRAND}`)).status).toBe(401);
  });
});
