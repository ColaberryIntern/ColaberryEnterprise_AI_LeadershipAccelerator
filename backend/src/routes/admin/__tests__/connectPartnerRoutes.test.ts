import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import { partnerWorld, PARTNER_A, NOBODY } from '../../../services/solutionPacks/partners/__tests__/memoryPartnerWorld';
import { createConnectAdminRouter } from '../connectRoutes';
import { PARTNERS_ADMIN_BASE } from '../connectPartnerRoutes';

/**
 * SP2.2 admin partner API through the real guards (requireAdmin, requireSection, requireConnectOperator, the flag-gated
 * mount) with in-memory stores: auth on every route, input validation, idempotent code creation, the customer record
 * and the approve / paid moves. Synthetic people only.
 */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const ALUMNI = `Bearer ${jwt.sign({ sub: PARTNER_A, email: 'pat@example.com', role: 'alumni' }, env.jwtSecret)}`;
const SOME_ID = '00000000-0000-4000-8000-0000000000aa';

function appWith(enabled = true) {
  const w = partnerWorld();
  const admin = createConnectAdminRouter({ store: w.sources, now: () => new Date('2027-01-11T16:00:00Z'), code: () => 'cod222' },
    undefined, undefined, undefined, undefined, undefined, { packs: { store: w.packs } }, undefined, w.deps);
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: admin }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, ...w };
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

const ROUTES = [
  ['get', PARTNERS_ADMIN_BASE],
  ['get', `${PARTNERS_ADMIN_BASE}/${PARTNER_A}`],
  ['post', `${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`],
  ['post', `${PARTNERS_ADMIN_BASE}/customers`],
  ['post', `${PARTNERS_ADMIN_BASE}/commissions/${SOME_ID}/approve`],
  ['post', `${PARTNERS_ADMIN_BASE}/commissions/${SOME_ID}/paid`],
] as const;

describe('auth', () => {
  it.each(ROUTES)('%s %s: 401 without a token or with a bad one, 403 for a non-operator admin or an alumni token', async (m, u) => {
    const { app, sources } = appWith();
    const before = sources.rows.length;
    expect((await request(app)[m](u).send({ pack_slug: 'insurance' })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', 'Bearer garbage').send({ pack_slug: 'insurance' })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', NOT_OPERATOR).send({ pack_slug: 'insurance' })).status).toBe(403);
    expect([401, 403]).toContain((await request(app)[m](u).set('Authorization', ALUMNI).send({ pack_slug: 'insurance' })).status);
    expect(sources.rows.length).toBe(before);
  });

  it('with the flag off every path is 404', async () => {
    const { app } = appWith(false);
    expect((await request(app).get(PARTNERS_ADMIN_BASE).set('Authorization', ALI)).status).toBe(404);
  });
});

describe('partner codes', () => {
  it('lists partners with their code count, and searches by name', async () => {
    const { app } = appWith();
    await request(app).post(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`).set('Authorization', ALI).send({ pack_slug: 'insurance' });
    const res = await request(app).get(PARTNERS_ADMIN_BASE).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.body.partners.find((p: { id: string }) => p.id === PARTNER_A).codes).toBe(1);
    const q = await request(app).get(PARTNERS_ADMIN_BASE).query({ q: 'sam' }).set('Authorization', ALI);
    expect(q.body.partners.map((p: { name: string }) => p.name)).toEqual(['Sam Sample']);
    expect((await request(app).get(PARTNERS_ADMIN_BASE).query({ q: 'x'.repeat(121) }).set('Authorization', ALI)).status).toBe(400);
  });

  it('creates the code once (201 then 200, same code) and the detail shows its link and QR', async () => {
    const { app } = appWith();
    const url = `${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`;
    const first = await request(app).post(url).set('Authorization', ALI).send({ pack_slug: 'insurance' });
    expect(first.status).toBe(201);
    expect(first.body.source.url).toBe(`https://enterprise.colaberry.ai/solutions/insurance?s=${first.body.source.code}`);
    const again = await request(app).post(url).set('Authorization', ALI).send({ pack_slug: 'insurance' });
    expect([again.status, again.body.source.code, again.body.created]).toEqual([200, first.body.source.code, false]);
    const detail = await request(app).get(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}`).set('Authorization', ALI);
    expect(detail.status).toBe(200);
    expect(detail.body.links[0]).toMatchObject({ pack_slug: 'insurance', url: first.body.source.url, visits: 0, customers: 0 });
    expect(detail.body.links[0].qr_png_data_uri).toMatch(/^data:image\/png;base64,/);
  });

  it('400 on a bad body or id, 404 for an unknown partner or pack', async () => {
    const { app } = appWith();
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`).set('Authorization', ALI).send({})).status).toBe(400);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`).set('Authorization', ALI).send({ pack_slug: 'insurance', extra: 1 })).status).toBe(400);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/not-a-uuid/sources`).set('Authorization', ALI).send({ pack_slug: 'insurance' })).status).toBe(400);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/${NOBODY}/sources`).set('Authorization', ALI).send({ pack_slug: 'insurance' })).status).toBe(404);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`).set('Authorization', ALI).send({ pack_slug: 'plumbing' })).status).toBe(404);
    expect((await request(app).get(`${PARTNERS_ADMIN_BASE}/${NOBODY}`).set('Authorization', ALI)).status).toBe(404);
  });
});

describe('customers and commission', () => {
  async function withCustomer() {
    const w = appWith();
    const src = await request(w.app).post(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}/sources`).set('Authorization', ALI).send({ pack_slug: 'insurance' });
    const body = { source_id: src.body.source.id, customer_name: 'Sample Agency', contact_email: 'owner@example.com', monthly_fee_cents: 49_900, months_billed: 2 };
    return { ...w, body };
  }

  it('records a customer (201), a repeat is 200 with nothing added, and a fee change is 409', async () => {
    const { app, body, ledger } = await withCustomer();
    const first = await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send(body);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ created: true, added: 2, months_recorded: 2 });
    const again = await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send(body);
    expect([again.status, again.body.added]).toEqual([200, 0]);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send({ ...body, monthly_fee_cents: 1 })).status).toBe(409);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send({ ...body, monthly_fee_cents: 'lots' })).status).toBe(400);
    expect(ledger.commissions.every((c) => c.payment_status === 'pending')).toBe(true);
  });

  it('approve then paid; paying a pending month is 409; a bad id is 400 and an unknown one 404', async () => {
    const { app, body, ledger } = await withCustomer();
    await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send(body);
    const [m1, m2] = ledger.commissions.map((c) => c.id);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/${m2}/paid`).set('Authorization', ALI)).status).toBe(409);
    const ok = await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/${m1}/approve`).set('Authorization', ALI);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ changed: true, commission: { payment_status: 'approved', amount_cents: 4_990 } });
    const paid = await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/${m1}/paid`).set('Authorization', ALI);
    expect(paid.body).toMatchObject({ changed: true, commission: { payment_status: 'paid' } });
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/${m1}/paid`).set('Authorization', ALI)).body.changed).toBe(false);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/nope/approve`).set('Authorization', ALI)).status).toBe(400);
    expect((await request(app).post(`${PARTNERS_ADMIN_BASE}/commissions/${SOME_ID}/approve`).set('Authorization', ALI)).status).toBe(404);
    const detail = await request(app).get(`${PARTNERS_ADMIN_BASE}/${PARTNER_A}`).set('Authorization', ALI);
    expect(detail.body.totals).toEqual({ pending_cents: 4_990, approved_cents: 0, paid_cents: 4_990, owed_cents: 4_990 });
  });

  it('a store failure is a logged 500 that says nothing about the cause', async () => {
    const { app, body, ledger } = await withCustomer();
    ledger.failNextAdd = true;
    const res = await request(app).post(`${PARTNERS_ADMIN_BASE}/customers`).set('Authorization', ALI).send(body);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('connection');
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).filter((l) => l.includes('pack_partner_customer_failed'));
    expect(logged.length).toBeGreaterThan(0);
  });
});
