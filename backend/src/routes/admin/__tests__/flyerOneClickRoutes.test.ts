import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryFlyerStore, type MemorySource } from '../../../services/flyerJobs/__tests__/memoryFlyerStore';
import { hashFlyerToken } from '../../../services/flyerJobs/flyerToken';
import { OneClickResponse, OptionsResponse } from '../../../schemas/flyerJobSchemas';
import { createConnectAdminRouter } from '../connectRoutes';

/** FJ2 admin routes through the real guards, with in-memory stores and a fake PDF renderer. */
const token = (claims: object) => `Bearer ${jwt.sign({ sub: '11111111-1111-4111-8111-111111111111', email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ email: 'someone@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const BASE = '/api/admin/connect/flyer-jobs';
const NONE = '0f1e0000-0000-4000-8000-00000000a001';
const BODY = { request_id: 'ab12cd34-0000-4000-8000-000000000001', town: 'Plano', mix: [{ place_type: 'library', count: 2 }], budget_cents: 5000, pickup_name: 'Sample Person' };

function world() {
  const sources: MemorySource[] = [];
  const { store } = memoryFlyerStore(sources);
  let n = 0;
  const renderPdf = jest.fn(async (cards: unknown[]) => Buffer.from(`%PDF ${cards.length}`));
  const admin = createConnectAdminRouter({ store: memoryStore(), now: () => new Date(), code: () => 'cod222' }, undefined, undefined, undefined, undefined, undefined, undefined, {
    store, baseUrl: 'https://example.test', renderPdf, mintToken: () => { n += 1; return String(n).repeat(43).slice(0, 43); },
    mintSource: async (raw) => {
      const { name } = raw as { name: string };
      const found = sources.find((s) => s.name === name);
      if (found) return { source: found };
      const s = { id: `0f1e0000-0000-4000-8000-${String(sources.length + 1).padStart(12, '0')}`, slug: name, name, code: `c${sources.length}`, area: null };
      sources.push(s);
      return { source: s };
    },
  });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: admin }, true);
  const call = (m: 'get' | 'post' | 'put', p: string, auth: string | null = ALI) => { const r = request(app)[m](`${BASE}${p}`); return auth ? r.set('Authorization', auth) : r; };
  return { store, renderPdf, call };
}
let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

it.each([['get', '/options'], ['post', '/one-click'], ['post', `/${NONE}/new-link`], ['get', `/${NONE}/flyers.pdf`], ['put', `/${NONE}/stops`]] as const)(
  '%s %s: 401 without a token, 403 for an admin who is not the operator', async (m, p) => {
    const w = world();
    expect((await w.call(m, p, null).send(BODY)).status).toBe(401);
    expect((await w.call(m, p, NOT_OPERATOR).send(BODY)).status).toBe(403);
    expect(await w.store.listJobs(10)).toEqual([]);
  });

it('options lists towns and place types', async () => {
  const res = await world().call('get', '/options');
  expect(OptionsResponse.safeParse(res.body).success).toBe(true);
  expect(res.body.towns).toContain('Plano');
});

it('one click: 201 with the link once, then 200 with only the job for the same request', async () => {
  const w = world();
  const first = await w.call('post', '/one-click').send(BODY);
  expect(first.status).toBe(201);
  expect(first.headers['cache-control']).toBe('private, no-store');
  expect(OneClickResponse.safeParse(first.body).success).toBe(true);
  expect(first.body).toMatchObject({ cards: 2, job: { area: 'Plano', budget_cents: 5000, pickup: { name: 'Sample Person' } } });
  const again = await w.call('post', '/one-click').send(BODY);
  expect(again.status).toBe(200);
  expect(again.body).toEqual({ job: first.body.job, existing: true });
  expect((await w.call('post', '/one-click').send({ ...BODY, town: 'Austin' })).status).toBe(400);
  const view = await w.call('get', `/${first.body.job.id}`);
  expect(view.body.nearby_stores).toHaveLength(6);
});

it('a new link replaces the old one; 409 when paid, 404 when unknown', async () => {
  const w = world();
  const { body } = await w.call('post', '/one-click').send(BODY);
  const res = await w.call('post', `/${body.job.id}/new-link`);
  expect(res.status).toBe(200);
  expect(res.body.link).not.toBe(body.link);
  expect(await w.store.findJobByTokenHash(hashFlyerToken(body.link.split('/').pop()))).toBeNull();
  await w.store.markPaid(body.job.id);
  expect((await w.call('post', `/${body.job.id}/new-link`)).status).toBe(409);
  expect((await w.call('post', `/${NONE}/new-link`)).status).toBe(404);
});

it('planned stops: made with the job, replaced as a whole, the same save twice changes nothing, and every bad case is refused', async () => {
  const w = world();
  const A = { name: 'Sample Coffee', address: '100 Sample St, Plano, TX 75075' };
  const B = { name: 'Example Library', address: '200 Example Ave, Plano, TX 75074' };
  const { mix: _mix, ...rest } = BODY;
  const made = await w.call('post', '/one-click').send({ ...rest, stops: [A, B] });
  expect(made.status).toBe(201);
  expect(made.body.card_list.map((c: { stop: unknown }) => c.stop)).toEqual([A, B]);
  const id = made.body.job.id;
  const planned = async () => (await w.call('get', `/${id}`)).body.cards.map((c: { stop: { name: string } | null }) => c.stop?.name ?? null);
  for (let i = 0; i < 2; i += 1) {
    const res = await w.call('put', `/${id}/stops`).send({ stops: [B] });
    expect([res.status, res.body]).toEqual([200, { saved: 1 }]);
    expect(await planned()).toEqual(['Example Library', null]);
  }
  const many = await w.call('put', `/${id}/stops`).send({ stops: [A, B, { name: 'C', address: '3 C St' }] });
  expect([many.status, many.body.error]).toEqual([400, 'There are more stops than cards in this job.']);
  const twice = await w.call('put', `/${id}/stops`).send({ stops: [A, A] });
  expect([twice.status, twice.body.error]).toEqual([400, `This address is listed twice: ${A.address}`]);
  expect((await w.call('put', `/${NONE}/stops`).send({ stops: [] })).status).toBe(404);
  expect((await w.call('put', '/nope/stops').send({ stops: [] })).status).toBe(400);
  expect(await planned()).toEqual(['Example Library', null]);
  await w.store.markPaid(id);
  expect((await w.call('put', `/${id}/stops`).send({ stops: [] })).status).toBe(409);
});

it('the PDF is private; unknown is 404, malformed 400, and a render failure 500 with a plain message', async () => {
  const w = world();
  const { body } = await w.call('post', '/one-click').send(BODY);
  const res = await w.call('get', `/${body.job.id}/flyers.pdf`);
  expect(res.headers['content-type']).toBe('application/pdf');
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(res.body.toString()).toBe('%PDF 2');
  expect((await w.call('get', `/${NONE}/flyers.pdf`)).status).toBe(404);
  expect((await w.call('get', '/nope/flyers.pdf')).status).toBe(400);
  w.renderPdf.mockRejectedValueOnce(new Error('browser crashed at /secret/path'));
  const bad = await w.call('get', `/${body.job.id}/flyers.pdf`);
  expect(bad.status).toBe(500);
  expect(JSON.stringify(bad.body)).not.toContain('secret');
});
