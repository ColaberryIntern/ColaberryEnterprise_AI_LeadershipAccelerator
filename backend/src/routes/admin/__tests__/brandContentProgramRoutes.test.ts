/**
 * BE1.4: the content program routes. Real JWTs through the real requireAdmin (only env is mocked),
 * and a fake store. The flag-off fall-through is proved on the real adminRoutes module in
 * brandContentRealAdminRoutes.test.ts; this file pins the mount order in adminRoutes.ts source.
 */
import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const SECRET = ['test', 'secret', 'bce'].join('-');
jest.mock('../../../config/env', () => ({ env: { jwtSecret: ['test', 'secret', 'bce'].join('-'), nodeEnv: 'test', databaseUrl: 'postgres://u:p@127.0.0.1:1/none' } }));
jest.mock('../../../modules/tenancy/adminScopeBridge', () => ({ contextFromAdminRequest: jest.fn() }));

import { pathToSection } from '../../../middlewares/mgmtSectionGate';
import { brandContentProgramRoutes, type PermissionCheck } from '../brandContentProgramRoutes';
import type { HistoryRow, ProgramStore, ProgramView } from '../../../services/brandContent/programStore';
import { diffProgram } from '../../../services/brandContent/programEdit';

const ALI = '7865c726-ea85-4ed3-bbd7-8413e334ecad';
const OTHER = '1b1f3c0e-5b0a-4a51-9d0e-2a4f6f1d9e10';
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const NO_PROGRAM_BRAND = '3f0d1c39-77f2-4b8e-9f43-0c6b8e7f2a11';
const BASE = '/api/admin/marketing/brand-content/program';

const tokenFor = (sub: string, email: string, role = 'admin') => jwt.sign({ sub, email, role }, SECRET);
const ali = () => tokenFor(ALI, 'ali@colaberry.com');
const other = () => tokenFor(OTHER, 'someone@colaberry.com');

function fakeStore() {
  const program: ProgramView = {
    id: 'p1', tenant_id: 't1', brand_id: BRAND, updated_at: '2026-12-11T00:00:00.000Z',
    fields: { autonomy_level: 2, digest_time_local: '18:00', daily_ai_cap_usd: 5, link_placement: 'end_of_post', approver_admin_id: null },
  };
  const history: HistoryRow[] = [];
  const store: ProgramStore = {
    getByBrand: async (b) => (b === BRAND ? { ...program, fields: { ...program.fields } } : null),
    applyEdit: async (_id, edit, actor) => {
      const diff = diffProgram(program.fields, edit);
      const changed = Object.keys(diff);
      if (changed.length > 0) {
        Object.assign(program.fields, edit);
        history.unshift({ id: `e${history.length + 1}`, actor_admin_id: actor, diff, created_at: new Date().toISOString() });
      }
      return { program: { ...program, fields: { ...program.fields } }, changed };
    },
    history: async () => history,
  };
  return { store, program, history };
}

/** Ali (by identity) is permitted; anyone else is not. The real tenancy check is unit-tested separately below. */
const aliOnly: PermissionCheck = async (admin) => admin.email === 'ali@colaberry.com';

function appWith(store: ProgramStore, permitted: PermissionCheck = aliOnly) {
  const a = express();
  a.use(express.json());
  a.use(brandContentProgramRoutes(store, permitted));
  return a;
}

describe('BE1.4 content program routes (flag on)', () => {
  it('GET returns the program to Ali', async () => {
    const { store } = fakeStore();
    const r = await request(appWith(store)).get(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`);
    expect(r.status).toBe(200);
    expect(r.body.program.fields.autonomy_level).toBe(2);
  });

  it('no session is 401; an admin who is not permitted on the brand is 403 and sees nothing', async () => {
    const { store } = fakeStore();
    expect((await request(appWith(store)).get(`${BASE}?brandId=${BRAND}`)).status).toBe(401);
    const r = await request(appWith(store)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${other()}`).send({ autonomy_level: 1 });
    expect(r.status).toBe(403);
    expect(r.body.program).toBeUndefined();
    expect((await request(appWith(store)).get(`${BASE}/history?brandId=${BRAND}`).set('Authorization', `Bearer ${other()}`)).status).toBe(403);
  });

  it.each([
    ['autonomy level 3 (reserved)', { autonomy_level: 3 }],
    ['autonomy level 0', { autonomy_level: 0 }],
    ['an invalid time', { digest_time_local: '25:00' }],
    ['a 12-hour time', { digest_time_local: '6:00 PM' }],
    ['a slot time that is not HH:MM', { slot_grid: { slot_times_local: { am: '7.45' }, slots: [] } }],
    ['a slot whose key has no time', { slot_grid: { slot_times_local: { am: '07:45' }, slots: [{ day: 'mon', slot_key: 'pm', pillar: 'build', format: 'text' }] } }],
    ['a pillar whose minimum exceeds its maximum', { pillars: [{ key: 'pov', label: 'Point of view', min_per_week: 3, max_per_week: 2 }] }],
    ['a negative daily AI cap', { daily_ai_cap_usd: -1 }],
    ['a clip cutter setting that is not true or false', { clip_cutter_enabled: 'yes' }],
    ['an unknown field', { enabled: true }],
    ['an empty edit', {}],
    ['an approver that is not a UUID', { approver_admin_id: 'ali' }],
  ])('400 for %s', async (_name, body) => {
    const { store, history } = fakeStore();
    const r = await request(appWith(store)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`).send(body);
    expect(r.status).toBe(400);
    expect(history).toHaveLength(0);
  });

  it('400 for a brandId that is not a UUID; 404 for a brand with no program', async () => {
    const { store } = fakeStore();
    expect((await request(appWith(store)).get(`${BASE}?brandId=nope`).set('Authorization', `Bearer ${ali()}`)).status).toBe(400);
    expect((await request(appWith(store)).get(`${BASE}?brandId=${NO_PROGRAM_BRAND}`).set('Authorization', `Bearer ${ali()}`)).status).toBe(404);
  });

  it('an edit appears in history with the actor, the time, and before and after', async () => {
    const { store } = fakeStore();
    const app = appWith(store);
    const put = await request(app).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`).send({ autonomy_level: 1, digest_time_local: '17:30' });
    expect(put.status).toBe(200);
    expect(put.body.changed.sort()).toEqual(['autonomy_level', 'digest_time_local']);
    const h = await request(app).get(`${BASE}/history?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`);
    expect(h.body.history).toHaveLength(1);
    expect(h.body.history[0]).toMatchObject({ actor_admin_id: ALI, diff: { autonomy_level: { before: 2, after: 1 }, digest_time_local: { before: '18:00', after: '17:30' } } });
    expect(Number.isNaN(Date.parse(h.body.history[0].created_at))).toBe(false);
  });

  it('BE5.3: Ali can turn the clip cutter on (M0 Q6 default off), and the change is in history', async () => {
    const { store } = fakeStore();
    const app = appWith(store);
    const put = await request(app).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`).send({ clip_cutter_enabled: true });
    expect(put.status).toBe(200);
    expect(put.body.changed).toEqual(['clip_cutter_enabled']);
    const h = await request(app).get(`${BASE}/history?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`);
    expect(h.body.history[0]).toMatchObject({ diff: { clip_cutter_enabled: { before: null, after: true } } });
  });

  it('is idempotent: the same edit twice writes one history row', async () => {
    const { store, history } = fakeStore();
    const app = appWith(store);
    await request(app).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`).send({ autonomy_level: 1 });
    const again = await request(app).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`).send({ autonomy_level: 1 });
    expect(again.status).toBe(200);
    expect(again.body.changed).toEqual([]);
    expect(history).toHaveLength(1);
  });

  it('a store failure is a 500 with no detail leaked', async () => {
    const { store } = fakeStore();
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken: ProgramStore = { ...store, getByBrand: async () => { throw new Error('connection refused at 10.0.0.5'); } };
    const r = await request(appWith(broken)).get(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${ali()}`);
    err.mockRestore();
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.5');
  });

  it('maps to the brands section, above the broad marketing row', () => {
    expect(pathToSection(BASE)).toBe('brands');
    expect(pathToSection('/api/admin/marketing/campaign-x')).toBe('campaigns');
  });
});

describe('BE2.6 audit: who approves is not an ordinary edit', () => {
  const editor = () => tokenFor(OTHER, 'someone@colaberry.com');
  const boss = () => tokenFor('9d0e2a4f-6f1d-4e10-8b0a-4a511b1f0c3e', 'boss@colaberry.com', 'super_admin');
  const everyone: PermissionCheck = async () => true; // a brand.write admin or a super_admin passes the brand rule

  it('an editor or a super_admin cannot name themselves (or anyone) approver; nothing is written', async () => {
    const { store, program, history } = fakeStore();
    for (const t of [editor(), boss()]) {
      const r = await request(appWith(store, everyone)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${t}`).send({ approver_admin_id: OTHER });
      expect(r.status).toBe(403);
      expect(r.body.error_class).toBe('NotApprover');
    }
    expect(program.fields.approver_admin_id).toBeNull();
    expect(history).toHaveLength(0);
  });

  it('an editor may still change other fields, and may resend the approver unchanged', async () => {
    const { store, program } = fakeStore();
    const r = await request(appWith(store, everyone)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${editor()}`).send({ autonomy_level: 1, approver_admin_id: null });
    expect(r.status).toBe(200);
    expect(program.fields.autonomy_level).toBe(1);
  });

  it('Ali (any email case) names the approver, and that approver can hand it on; the old one then cannot take it back', async () => {
    const { store, program } = fakeStore();
    const aliUpper = tokenFor(ALI, 'Ali@Colaberry.com');
    expect((await request(appWith(store, everyone)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${aliUpper}`).send({ approver_admin_id: OTHER })).status).toBe(200);
    expect(program.fields.approver_admin_id).toBe(OTHER);
    const NEXT = '4a511b1f-0c3e-4d0e-9a4f-6f1d9e102a4f';
    expect((await request(appWith(store, everyone)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${editor()}`).send({ approver_admin_id: NEXT })).status).toBe(200);
    expect(program.fields.approver_admin_id).toBe(NEXT);
    expect((await request(appWith(store, everyone)).put(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${editor()}`).send({ approver_admin_id: OTHER })).status).toBe(403);
  });
});

describe('BE6.2 a producer sees only briefs, never the program', () => {
  it('a producer who would pass brand.write is 403 on the program GET, PUT, history and LinkedIn status; nothing is written', async () => {
    const { store, history } = fakeStore();
    const PRODUCER = '9a8b7c6d-1111-4222-8333-444455556666';
    const producerProgram: ProgramStore = {
      ...store,
      getByBrand: async (b) => { const p = await store.getByBrand(b); return p ? { ...p, fields: { ...p.fields, producer_admin_ids: [PRODUCER] } } : null; },
    };
    const app = appWith(producerProgram, async () => true);
    const auth = `Bearer ${tokenFor(PRODUCER, 'producer@colaberry.com')}`;
    for (const sub of ['', '/history']) {
      const r = await request(app).get(`${BASE}${sub}?brandId=${BRAND}`).set('Authorization', auth);
      expect([r.status, r.body.error_class]).toEqual([403, 'NotForProducers']);
    }
    expect((await request(app).get(`/api/admin/marketing/brand-content/linkedin?brandId=${BRAND}`).set('Authorization', auth)).status).toBe(403);
    const put = await request(app).put(`${BASE}?brandId=${BRAND}`).set('Authorization', auth).send({ autonomy_level: 1 });
    expect(put.status).toBe(403);
    expect(history).toHaveLength(0);
    const editor = await request(app).get(`${BASE}?brandId=${BRAND}`).set('Authorization', `Bearer ${other()}`);
    expect(editor.status).toBe(200); // same permission, not a producer: let in
  });
});

describe('BE1.4 default permission (NF-3)', () => {
  const { contextFromAdminRequest } = jest.requireMock('../../../modules/tenancy/adminScopeBridge') as { contextFromAdminRequest: jest.Mock };
  const program = fakeStore().program;
  it('Ali and super_admins are permitted without a tenancy lookup', async () => {
    const { defaultPermission } = await import('../brandContentProgramRoutes');
    contextFromAdminRequest.mockReset();
    expect(await defaultPermission({ sub: ALI, email: 'ali@colaberry.com', role: 'admin' }, program)).toBe(true);
    expect(await defaultPermission({ sub: OTHER, email: 'x@colaberry.com', role: 'super_admin' }, program)).toBe(true);
    expect(contextFromAdminRequest).not.toHaveBeenCalled();
  });
  it('another admin needs brand access AND brand.write; with no membership they are refused', async () => {
    const { defaultPermission } = await import('../brandContentProgramRoutes');
    const base = { isPlatformSuperAdmin: false, tenantId: 't1', authorizedTenantIds: ['t1'], brandId: BRAND, authorizedBrandIds: [BRAND] };
    contextFromAdminRequest.mockResolvedValueOnce({ ...base, roles: ['brand_admin'] });
    expect(await defaultPermission({ sub: OTHER, email: 'x@colaberry.com', role: 'admin' }, program)).toBe(true);
    contextFromAdminRequest.mockResolvedValueOnce({ ...base, roles: ['viewer'] });
    expect(await defaultPermission({ sub: OTHER, email: 'x@colaberry.com', role: 'admin' }, program)).toBe(false);
    contextFromAdminRequest.mockResolvedValueOnce({ ...base, roles: ['brand_admin'], brandId: null, authorizedBrandIds: ['another-brand'] });
    expect(await defaultPermission({ sub: OTHER, email: 'x@colaberry.com', role: 'admin' }, program)).toBe(false);
    contextFromAdminRequest.mockResolvedValueOnce({ isPlatformSuperAdmin: false, tenantId: null, authorizedTenantIds: [], brandId: null, authorizedBrandIds: null, roles: [] });
    expect(await defaultPermission({ sub: OTHER, email: 'x@colaberry.com', role: 'admin' }, program)).toBe(false);
  });
});

describe('BE1.4 mount order (the flag-off behavior itself is proved on the real module in brandContentRealAdminRoutes.test.ts)', () => {
  it('adminRoutes.ts calls mountBrandContent above every router that carries a bare requireAdmin', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'adminRoutes.ts'), 'utf8');
    const at = src.indexOf('\nmountBrandContent(router);');
    expect(at).toBeGreaterThan(0);
    for (const later of ['router.use(adminIntelligenceMounts);', 'router.use(ticketRoutes);', 'router.use(previewRoutes);', 'router.use(alertRoutes);']) {
      expect(src.indexOf(later)).toBeGreaterThan(at);
    }
    expect(src.indexOf('router.use(mgmtSectionGate);')).toBeLessThan(at);
  });
});
