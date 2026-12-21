/**
 * BE1.4: the flag-off fall-through, proved against the REAL adminRoutes module (no route mocks).
 *
 * adminRoutes.ts reads BRAND_CONTENT_ENGINE_ENABLED once, at import, when it calls mountBrandContent.
 * Each case therefore loads a fresh copy of the module inside jest.isolateModules with the flag set
 * the way that case needs it. Loading the whole admin tree takes about 20 s, hence the timeout.
 */
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

jest.setTimeout(180000);

const SECRET = ['real', 'admin', 'be14'].join('-');
const ALI = '7865c726-ea85-4ed3-bbd7-8413e334ecad';
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const BASE = '/api/admin/marketing/brand-content/program';

type Loaded = { app: express.Express; logs: string[] };

function loadAdmin(flag: string | undefined): Loaded {
  process.env.JWT_SECRET = SECRET;
  if (flag === undefined) delete process.env.BRAND_CONTENT_ENGINE_ENABLED;
  else process.env.BRAND_CONTENT_ENGINE_ENABLED = flag;
  const logs: string[] = [];
  const spy = jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(String(a[0])); });
  let adminRoutes: express.Router | undefined;
  try {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      adminRoutes = require('../../adminRoutes').default;
    });
  } finally {
    spy.mockRestore();
  }
  const app = express();
  app.use(express.json());
  app.use(adminRoutes as express.Router);
  return { app, logs };
}

const session = () => `Bearer ${jwt.sign({ sub: ALI, email: 'ali@colaberry.com', role: 'admin' }, SECRET)}`;

const disabledLines = (logs: string[]) => logs
  .map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } })
  .filter((l): l is Record<string, unknown> => !!l && l.event === 'brand_content_engine' && l.outcome === 'disabled'
    && (l.context as Record<string, unknown> | undefined)?.surface === 'routes');

afterAll(() => { delete process.env.BRAND_CONTENT_ENGINE_ENABLED; });

describe('BE1.4 flag off, real adminRoutes', () => {
  it('GET, PUT and history are 404 for a signed-in admin, 401 without a session, and boot logs one disabled line', async () => {
    const { app, logs } = loadAdmin(undefined);
    const q = `?brandId=${BRAND}`;
    expect((await request(app).get(`${BASE}${q}`).set('Authorization', session())).status).toBe(404);
    expect((await request(app).put(`${BASE}${q}`).set('Authorization', session()).send({ autonomy_level: 1 })).status).toBe(404);
    expect((await request(app).get(`${BASE}/history${q}`).set('Authorization', session())).status).toBe(404);
    expect((await request(app).get(`${BASE}${q}`)).status).toBe(401);
    // BE2.1: the approval queue is behind the same switch.
    const QUEUE = '/api/admin/marketing/brand-content/queue';
    expect((await request(app).get(`${QUEUE}${q}`).set('Authorization', session())).status).toBe(404);
    expect((await request(app).post(`${QUEUE}/5b0a4a51-1b1f-4c0e-9d0e-2a4f6f1d9e10/approve${q}`).set('Authorization', session()).send({ revision: 1 })).status).toBe(404);
    expect((await request(app).get(`${QUEUE}${q}`)).status).toBe(401);
    // BE7.4 BREAK (flag off): Release 4's links, leads and results routes sit behind the same switch.
    const R4 = '/api/admin/marketing/brand-content';
    expect((await request(app).post(`${R4}/links/profile${q}`).set('Authorization', session()).send({})).status).toBe(404);
    expect((await request(app).get(`${R4}/leads${q}`).set('Authorization', session())).status).toBe(404);
    expect((await request(app).get(`${R4}/results${q}`).set('Authorization', session())).status).toBe(404);
    expect((await request(app).post(`${R4}/results/manual${q}`).set('Authorization', session()).send({})).status).toBe(404);
    expect(disabledLines(logs)).toHaveLength(1);
  });
});

describe('BE1.4 flag on, real adminRoutes', () => {
  it('the route is mounted: a bad brandId reaches the handler and is a 400, and no disabled line is logged', async () => {
    const { app, logs } = loadAdmin('true');
    const r = await request(app).get(`${BASE}?brandId=not-a-uuid`).set('Authorization', session());
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'brandId must be a UUID' });
    const queue = await request(app).get('/api/admin/marketing/brand-content/queue?brandId=not-a-uuid').set('Authorization', session());
    expect(queue.status).toBe(400); // BE2.1: mounted with the switch on
    // BE7.4: the R4 paths the flag-off test expects 404 on are real paths: with the switch on they reach a handler.
    const results = await request(app).get('/api/admin/marketing/brand-content/results?brandId=not-a-uuid').set('Authorization', session());
    expect(results.status).not.toBe(404);
    expect(disabledLines(logs)).toHaveLength(0);
  });
});
