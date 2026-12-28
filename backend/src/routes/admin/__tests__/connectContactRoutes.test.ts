import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { Deps } from '../../../services/synapseConnect/leadSourceService';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { memoryContactDeps } from '../../../services/synapseConnect/__tests__/memoryContactDeps';
import { createConnectAdminRouter } from '../connectRoutes';

/** SC5.4: the contacts API through the real requireAdmin, requireSection and operator allowlist. Invented people only. */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const MGMT_ADMIN_NOT_ALLOWED = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const ALLOWLISTED_WITHOUT_SECTION = token({ role: 'admin', mgmt_role: 'marketing' });
const ID = '00000000-0000-4000-8000-000000000001';
const BASE = '/api/admin/connect/contacts';

function appWith(enabled = true) {
  const m = memoryContactDeps();
  const deps: Deps = { store: memoryStore(), now: () => new Date('2026-12-28T18:00:00Z'), code: () => 'cod222' };
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: createConnectAdminRouter(deps, m.deps) }, enabled);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, m };
}
const capture = { capture_id: 'cap-route-0001', method: 'card_photo', fields: { name: 'Marisol Ortega', company: 'Ortega Fabrication', email: 'marisol@example.com' }, private_note: 'Quote by Friday.' };

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

const ROUTES: Array<['get' | 'post' | 'patch', string]> = [
  ['post', BASE], ['get', `${BASE}/${ID}`], ['patch', `${BASE}/${ID}`], ['post', `${BASE}/${ID}/attach`], ['post', `${BASE}/${ID}/confirm`],
];

describe('auth matrix (every contacts route)', () => {
  it.each(ROUTES)('%s %s: 401 without a session', async (method, path) => {
    expect((await request(appWith().app)[method](path)).status).toBe(401);
  });
  it.each(ROUTES)('%s %s: 403 for a management admin not on the allowlist', async (method, path) => {
    expect((await request(appWith().app)[method](path).set('Authorization', MGMT_ADMIN_NOT_ALLOWED)).status).toBe(403);
  });
  it.each(ROUTES)('%s %s: 403 for an allowlisted email whose role lacks the section', async (method, path) => {
    expect((await request(appWith().app)[method](path).set('Authorization', ALLOWLISTED_WITHOUT_SECTION)).status).toBe(403);
  });
  it.each(ROUTES)('%s %s: 404 with the flag off', async (method, path) => {
    expect((await request(appWith(false).app)[method](path).set('Authorization', ALI)).status).toBe(404);
  });
});

describe('contacts API for Ali', () => {
  it('save is 201, the same capture again is 200 with the same id, and the private note stays on the admin side', async () => {
    const { app, m } = appWith();
    const a = await request(app).post(BASE).set('Authorization', ALI).send(capture);
    const b = await request(app).post(BASE).set('Authorization', ALI).send(capture);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.contact.id).toBe(a.body.contact.id);
    expect(a.body.contact.private_note).toBe('Quote by Friday.');
    expect(m.contacts).toHaveLength(1);
  });

  it('confirm makes one lead; confirming again changes nothing', async () => {
    const { app, m } = appWith();
    const { body } = await request(app).post(BASE).set('Authorization', ALI).send(capture);
    const one = await request(app).post(`${BASE}/${body.contact.id}/confirm`).set('Authorization', ALI);
    const two = await request(app).post(`${BASE}/${body.contact.id}/confirm`).set('Authorization', ALI);
    expect(one.status).toBe(200);
    expect(one.body.contact).toMatchObject({ status: 'confirmed', lead_id: 1, cannot_be_lead_reason: null });
    expect(two.body.contact.lead_id).toBe(1);
    expect(m.leads).toHaveLength(1);
  });

  it('no email: confirmed with the reason it cannot be a lead yet', async () => {
    const { app } = appWith();
    const { body } = await request(app).post(BASE).set('Authorization', ALI).send({ ...capture, fields: { name: 'Dev Patel' } });
    const r = await request(app).post(`${BASE}/${body.contact.id}/confirm`).set('Authorization', ALI);
    expect(r.body).toMatchObject({ lead: null, contact: { status: 'confirmed', lead_id: null, cannot_be_lead_reason: expect.stringMatching(/cannot be a lead/) } });
  });

  it('400 on a malformed capture or attach body, 404 on a bad or unknown id, 409 on an email clash', async () => {
    const { app } = appWith();
    expect((await request(app).post(BASE).set('Authorization', ALI).send({ ...capture, capture_id: 'x' })).status).toBe(400);
    expect((await request(app).get(`${BASE}/not-a-uuid`).set('Authorization', ALI)).status).toBe(404);
    expect((await request(app).get(`${BASE}/${ID.replace(/1$/, '9')}`).set('Authorization', ALI)).status).toBe(404);
    const a = (await request(app).post(BASE).set('Authorization', ALI).send(capture)).body.contact;
    const b = (await request(app).post(BASE).set('Authorization', ALI).send({ ...capture, capture_id: 'cap-route-0002', fields: { name: 'Kai Lund', email: 'kai@example.com' } })).body.contact;
    expect((await request(app).post(`${BASE}/${b.id}/attach`).set('Authorization', ALI).send({ existing_id: 'nope' })).status).toBe(400);
    const clash = await request(app).patch(`${BASE}/${b.id}`).set('Authorization', ALI).send({ email: a.email });
    expect(clash.status).toBe(409);
    expect(clash.body.error_class).toBe('EmailClash');
  });

  it('responses are checked against their declared shape: an off-contract lead result fails loudly outside production', async () => {
    const { app, m } = appWith();
    m.deps.bridge = async () => ({ outcome: 'merged', leadId: 3 } as never);
    const { body } = await request(app).post(BASE).set('Authorization', ALI).send(capture);
    const r = await request(app).post(`${BASE}/${body.contact.id}/confirm`).set('Authorization', ALI);
    expect(r.status).toBe(500);
    expect(spies[2]).toHaveBeenCalledWith(expect.stringContaining('ContractViolation'));
  });

  it('a store failure is a 500 with no detail in the reply', async () => {
    const { app, m } = appWith();
    m.deps.byCaptureId = async () => { throw new Error('connection terminated'); };
    const r = await request(app).post(BASE).set('Authorization', ALI).send(capture);
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('connection terminated');
  });
});
