import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import QRCode from 'qrcode';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import { connectOperators, isConnectOperator } from '../../../services/synapseConnect/connectAccess';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { DEFAULT_ID, memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { CONNECT_ADMIN_BASE, createConnectAdminRouter } from '../connectRoutes';

/**
 * SC1.3: the Synapse Connect admin routes through the real requireAdmin and requireSection, with an in-memory store.
 * Auth matrix: 401 without a session, 403 without the section, 403 for a legacy all-sections admin token outside the
 * allowlist, 400 on a bad body or id; flag off answers 404.
 */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const ALI_OWNER = token({ role: 'super_admin', mgmt_role: 'owner' });
const LEGACY_ADMIN_NOT_ALLOWED = token({ sub: '22222222-2222-4222-8222-222222222222', email: 'ram@colaberry.com', role: 'super_admin' });
// A full management admin holds every section but inbox_content, synapse_connect included: only the allowlist stops it.
const MGMT_ADMIN_NOT_ALLOWED = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
// An allowlisted email on a scoped role without the section: only the section check stops it.
const ALLOWLISTED_WITHOUT_SECTION = token({ role: 'admin', mgmt_role: 'marketing' });
const SCOPED_WITH_EXTRA = token({ email: 'kes@colaberry.com', role: 'admin', mgmt_role: 'marketing', mgmt_extra_sections: ['synapse_connect'] });
const STUDENT = token({ role: 'participant' });

function appWith(enabled = true) {
  const store = memoryStore();
  const deps: Deps = { store, now: () => new Date('2026-12-28T18:00:00Z'), code: (() => { let i = 0; return () => `cod${String(++i).padStart(3, '2')}`; })() };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, store };
}

let logSpy: jest.SpyInstance;
let warnSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { logSpy.mockRestore(); warnSpy.mockRestore(); errSpy.mockRestore(); delete process.env.SYNAPSE_CONNECT_OPERATORS; });

const ROUTES: Array<['get' | 'post', string]> = [
  ['get', `${CONNECT_ADMIN_BASE}/sources`],
  ['post', `${CONNECT_ADMIN_BASE}/sources`],
  ['post', `${CONNECT_ADMIN_BASE}/sources/walk`],
  ['post', `${CONNECT_ADMIN_BASE}/sources/deactivate-all`],
  ['post', `${CONNECT_ADMIN_BASE}/sources/${DEFAULT_ID}/activate`],
  ['get', `${CONNECT_ADMIN_BASE}/sources/${DEFAULT_ID}/qr`],
];

describe('auth matrix (every route)', () => {
  it.each(ROUTES)('%s %s: 401 without a session', async (method, path) => {
    expect((await request(appWith().app)[method](path)).status).toBe(401);
  });
  it.each(ROUTES)('%s %s: 403 for a management admin not on the allowlist', async (method, path) => {
    const res = await request(appWith().app)[method](path).set('Authorization', MGMT_ADMIN_NOT_ALLOWED);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/private/);
  });
  it.each(ROUTES)('%s %s: 403 for an allowlisted email whose role lacks the section', async (method, path) => {
    const res = await request(appWith().app)[method](path).set('Authorization', ALLOWLISTED_WITHOUT_SECTION);
    expect(res.status).toBe(403);
    expect(res.body.error).not.toMatch(/private/);
  });
  it.each(ROUTES)('%s %s: 403 for a legacy all-sections admin token not on the allowlist', async (method, path) => {
    const res = await request(appWith().app)[method](path).set('Authorization', LEGACY_ADMIN_NOT_ALLOWED);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/private/);
  });
  it.each(ROUTES)('%s %s: 403 for a scoped role granted the section as an extra but not on the allowlist', async (method, path) => {
    expect((await request(appWith().app)[method](path).set('Authorization', SCOPED_WITH_EXTRA)).status).toBe(403);
  });
  it.each(ROUTES)('%s %s: 403 for a non-admin token', async (method, path) => {
    expect((await request(appWith().app)[method](path).set('Authorization', STUDENT)).status).toBe(403);
  });
  it.each(ROUTES)('%s %s: 401 for a tampered token', async (method, path) => {
    expect((await request(appWith().app)[method](path).set('Authorization', `${ALI}x`)).status).toBe(401);
  });
  it('the owner token for Ali passes, and so does an allowlisted second operator', async () => {
    expect((await request(appWith().app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI_OWNER)).status).toBe(200);
    process.env.SYNAPSE_CONNECT_OPERATORS = 'ali@colaberry.com, Ram@Colaberry.com';
    expect((await request(appWith().app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', LEGACY_ADMIN_NOT_ALLOWED)).status).toBe(200);
  });
});

describe('flag off', () => {
  it.each(ROUTES)('%s %s answers 404 even for Ali', async (method, path) => {
    expect((await request(appWith(false).app)[method](path).set('Authorization', ALI)).status).toBe(404);
  });
});

describe('sources', () => {
  it('lists the default as current when nothing is active', async () => {
    const res = await request(appWith().app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.body.current).toMatchObject({ slug: 'printed-card', is_default: true, connect_url: `${env.publicAppUrl}/ali?s=card` });
    expect(res.body.sources).toHaveLength(1);
  });

  it('creates (201), then the same name the same day returns the same source (200)', async () => {
    const { app, store } = appWith();
    const body = { name: 'Dallas AI Summit', kind: 'event', city: 'Dallas', starts_on: '2027-01-14' };
    const a = await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send(body);
    const b = await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send(body);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body).toEqual({ source: a.body.source, created: false });
    expect(store.rows.find((r) => r.id === a.body.source.id)?.created_by).toBe(ALI_ID);
  });

  it.each([
    [{}],
    [{ name: 'A', kind: 'party' }],
    [{ name: 'A', kind: 'event', starts_on: 'tomorrow' }],
    [{ name: 'A', kind: 'event', is_active: true }],
    [{ name: 'A'.repeat(201), kind: 'event' }],
  ])('400 on a bad body %j, and nothing is written', async (body) => {
    const { app, store } = appWith();
    const res = await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error_class).toBe('ValidationError');
    expect(store.rows).toHaveLength(1);
  });

  it('start a walk names it from the area and the Central date', async () => {
    const res = await request(appWith().app).post(`${CONNECT_ADMIN_BASE}/sources/walk`).set('Authorization', ALI).send({ area: 'Deep Ellum' });
    expect(res.status).toBe(201);
    expect(res.body.source).toMatchObject({ name: 'Deep Ellum walk, Dec 28, 2026', kind: 'walk' });
    expect((await request(appWith().app).post(`${CONNECT_ADMIN_BASE}/sources/walk`).set('Authorization', ALI).send({})).status).toBe(400);
  });

  it('activate B deactivates A; deactivate-all falls back to the default', async () => {
    const { app, store } = appWith();
    const a = (await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send({ name: 'A', kind: 'event' })).body.source;
    const b = (await request(app).post(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI).send({ name: 'B', kind: 'event' })).body.source;
    expect((await request(app).post(`${CONNECT_ADMIN_BASE}/sources/${a.id}/activate`).set('Authorization', ALI)).status).toBe(200);
    const res = await request(app).post(`${CONNECT_ADMIN_BASE}/sources/${b.id}/activate`).set('Authorization', ALI);
    expect(res.body.source).toMatchObject({ id: b.id, is_active: true });
    expect(store.rows.filter((r) => r.is_active).map((r) => r.id)).toEqual([b.id]);
    expect((await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI)).body.current.id).toBe(b.id);
    const off = await request(app).post(`${CONNECT_ADMIN_BASE}/sources/deactivate-all`).set('Authorization', ALI);
    expect(off.body).toMatchObject({ ok: true, current: { slug: 'printed-card' } });
  });

  it('activate: 400 on a malformed id, 404 on an unknown one, 403 for the default (not owned)', async () => {
    const { app } = appWith();
    expect((await request(app).post(`${CONNECT_ADMIN_BASE}/sources/not-a-uuid/activate`).set('Authorization', ALI)).status).toBe(400);
    expect((await request(app).post(`${CONNECT_ADMIN_BASE}/sources/33333333-3333-4333-8333-333333333333/activate`).set('Authorization', ALI)).status).toBe(404);
    expect((await request(app).post(`${CONNECT_ADMIN_BASE}/sources/${DEFAULT_ID}/activate`).set('Authorization', ALI)).status).toBe(403);
  });

  it('a token whose sub is not a UUID cannot activate (no admin id), but can still read', async () => {
    const odd = token({ sub: 'legacy-7' });
    const { app } = appWith();
    expect((await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', odd)).status).toBe(200);
    expect((await request(app).post(`${CONNECT_ADMIN_BASE}/sources/deactivate-all`).set('Authorization', odd)).status).toBe(403);
  });

  it('the QR is SVG of the short-code URL only, never cached', async () => {
    const res = await request(appWith().app).get(`${CONNECT_ADMIN_BASE}/sources/${DEFAULT_ID}/qr`).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.text || (res.body as Buffer).toString('utf8');
    expect(body).toBe(await QRCode.toString(`${env.publicAppUrl}/ali?s=card`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
    expect((await request(appWith().app).get(`${CONNECT_ADMIN_BASE}/sources/33333333-3333-4333-8333-333333333333/qr`).set('Authorization', ALI)).status).toBe(404);
  });

  it('a store failure is a logged 500 with no internals in the body', async () => {
    const { app, store } = appWith();
    store.list = async () => { throw new Error('connection terminated: password=hunter2'); };
    const res = await request(app).get(`${CONNECT_ADMIN_BASE}/sources`).set('Authorization', ALI);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|connection/);
    expect(errSpy.mock.calls.map((c) => JSON.parse(c[0] as string).event)).toContain('synapse_connect_sources_list_failed');
  });
});

describe('operator allowlist', () => {
  it('defaults to Ali, ignores blanks and junk, and is case-insensitive', () => {
    expect(connectOperators(undefined)).toEqual(['ali@colaberry.com']);
    expect(connectOperators(' , not-an-email ')).toEqual(['ali@colaberry.com']);
    expect(connectOperators('A@x.io,b@y.io')).toEqual(['a@x.io', 'b@y.io']);
    expect(isConnectOperator(' Ali@Colaberry.com ', ['ali@colaberry.com'])).toBe(true);
    expect(isConnectOperator(null, ['ali@colaberry.com'])).toBe(false);
    expect(isConnectOperator('ali@colaberry.com.evil.io', ['ali@colaberry.com'])).toBe(false);
  });
});
