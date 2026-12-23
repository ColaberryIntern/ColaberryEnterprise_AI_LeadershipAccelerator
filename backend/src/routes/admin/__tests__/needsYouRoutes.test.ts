/**
 * AN3.1: GET /api/admin/needs-you end to end through the real section gate and requireAdmin, with real signed tokens.
 * Only the counters are faked (their SQL is proven against Postgres in needsYouCounts.integration.test.ts).
 */
jest.mock('../../../services/needsYou/needsYouCounters', () => ({
  COUNTERS: new Proxy({}, { get: () => async () => 2 }),
  countGovWaiting: async () => 5,
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { NEEDS_YOU_KEYS } from '../../../services/needsYou/needsYouRows';
import { clearNeedsYouCache } from '../../../services/needsYou/needsYouService';
import router, { NEEDS_YOU_PATH as PATH, needsYouResponseSchema } from '../needsYouRoutes';

const as = (claims: object) => ({ Authorization: `Bearer ${jwt.sign({ sub: 'u1', email: 'x@example.test', role: 'admin', ...claims }, env.jwtSecret)}` });

const app = express();
app.use(mgmtSectionGate);
app.use(router);

beforeEach(() => { clearNeedsYouCache(); jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

describe('GET /api/admin/needs-you', () => {
  it('exposes exactly one route, a GET', () => {
    const routes = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack.filter((l) => l.route);
    expect(routes.map((l) => [l.route!.path, Object.keys(l.route!.methods)])).toEqual([[PATH, ['get']]]);
  });

  it('401 without a token, and with a bad one', async () => {
    expect((await request(app).get(PATH)).status).toBe(401);
    expect((await request(app).get(PATH).set('Authorization', 'Bearer nope')).status).toBe(401);
  });

  it('403 for the sales login, as on every requireAdmin route', async () => {
    expect((await request(app).get(PATH).set(as({ role: 'sales' }))).status).toBe(403);
  });

  it('an owner gets every row, matching the response contract, with a correlation id', async () => {
    const res = await request(app).get(PATH).set(as({ mgmt_role: 'owner' })).set('x-correlation-id', 'corr-1');
    expect(res.status).toBe(200);
    expect(needsYouResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.rows.map((r: { key: string }) => r.key)).toEqual([...NEEDS_YOU_KEYS]);
    expect(res.body.rows.find((r: { key: string }) => r.key === 'gov_waiting')).toEqual({ key: 'gov_waiting', count: 5 });
    expect(res.headers['x-correlation-id']).toBe('corr-1');
  });

  it('a scoped token gets only its rows; one holding none gets an empty list, not 403', async () => {
    const placement = await request(app).get(PATH).set(as({ mgmt_role: 'support', mgmt_extra_sections: ['placement'] }));
    expect(placement.status).toBe(200);
    expect(placement.body).toEqual({ rows: [{ key: 'placement_reviews', count: 2 }] });
    const none = await request(app).get(PATH).set(as({ mgmt_role: 'support' }));
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ rows: [] });
  });

  it('400 on any query parameter (the endpoint takes none)', async () => {
    expect((await request(app).get(`${PATH}?row=gov_waiting`).set(as({ mgmt_role: 'owner' }))).status).toBe(400);
  });

  it('the same request twice gives the same body', async () => {
    const a = await request(app).get(PATH).set(as({ mgmt_role: 'owner' }));
    const b = await request(app).get(PATH).set(as({ mgmt_role: 'owner' }));
    expect(b.body).toEqual(a.body);
  });
});
