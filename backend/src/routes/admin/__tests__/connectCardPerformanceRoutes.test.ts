import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mountSynapseConnect } from '../../../services/synapseConnect/mount';
import type { CardPerformanceStore, CardScope, RawCardReport } from '../../../services/synapseConnect/cardPerformanceStore';
import { memoryStore } from '../../../services/synapseConnect/__tests__/memoryLeadSourceStore';
import { createConnectAdminRouter } from '../connectRoutes';
import { CardPerformanceResponse } from '../../../schemas/cardPerformanceResponseSchema';

/**
 * Card performance API through the real guards (requireAdmin, requireSection, requireConnectOperator) with an
 * in-memory store: query validation (days, source), the report's contract, and the cost PATCH (validation, 404,
 * idempotency). The SQL itself runs against Postgres in cardPerformance.integration.test.ts.
 */
const ALI_ID = '11111111-1111-4111-8111-111111111111';
const token = (claims: object) => `Bearer ${jwt.sign({ sub: ALI_ID, email: 'ali@colaberry.com', role: 'super_admin', ...claims }, env.jwtSecret)}`;
const ALI = token({});
const NOT_OPERATOR = token({ sub: '33333333-3333-4333-8333-333333333333', email: 'ram@colaberry.com', role: 'admin', mgmt_role: 'admin' });
const SRC = '0f1e0000-0000-4000-8000-0000000000c1';
const PSRC = '0f1e0000-0000-4000-8000-0000000000c2';
const PACK = '0f1e0000-0000-4000-8000-0000000000d1';
const PROFILE = 'a1b2c3d4-0000-4000-8000-0000000000e1';
const URL = '/api/admin/connect/card-performance';
const COST = `/api/admin/connect/sources/${SRC}/cost`;

function fakeStore() {
  const calls: Array<{ days: number; scope: CardScope }> = [];
  const costs = new Map<string, number>([[SRC, 0]]);
  const store: CardPerformanceStore = {
    async load(days, scope): Promise<RawCardReport> {
      calls.push({ days, scope });
      return {
        window: { previous_from: '2026-12-17', from: '2026-12-24', today: '2026-12-30' },
        sessions: [], events: [], contacts: [], customers: [], internalSessions: 2, scannerSessions: 3,
        sources: [
          { id: SRC, slug: 'printed-card', name: 'Printed business card', kind: 'standing', cost_cents: costs.get(SRC) ?? null, city: null, starts_on: null, ends_on: null,
            solution_pack_id: null, pack_slug: null, partner_profile_id: null },
          { id: PSRC, slug: 'partner-sample-pack-a1b2c3d4', name: 'Sample Partner (Sample industry)', kind: 'standing', cost_cents: null, city: null, starts_on: null,
            ends_on: null, solution_pack_id: PACK, pack_slug: 'sample-pack', partner_profile_id: PROFILE },
        ],
        packs: [{ id: PACK, slug: 'sample-pack', industry: 'Sample industry', status: 'live' }],
        partners: [{ profile_id: PROFILE, name: 'Sample Partner' }],
        commissions: [{ profile_id: PROFILE, referral_id: null, amount_cents: 1234, payment_status: 'pending', source_id: null }],
      };
    },
    async setSourceCost(id, cents) { if (!costs.has(id)) return false; costs.set(id, cents); return true; },
    async sourceIdForSlug(slug) { return slug === 'printed-card' ? SRC : null; },
  };
  return { store, calls, costs };
}

function appWith() {
  const f = fakeStore();
  const admin = createConnectAdminRouter({ store: memoryStore(), now: () => new Date('2026-12-30T18:00:00Z'), code: () => 'cod222' },
    undefined, undefined, undefined, undefined, { store: f.store, now: () => new Date('2026-12-30T18:00:00Z') });
  const app = express();
  app.use(express.json());
  mountSynapseConnect(app, { adminRouter: admin }, true);
  app.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
  return { app, ...f };
}

let spies: jest.SpyInstance[] = [];
beforeEach(() => {
  delete process.env.SYNAPSE_CONNECT_OPERATORS;
  spies = (['log', 'warn', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

describe('auth', () => {
  it.each([['get', URL], ['patch', COST]] as const)('%s %s: 401 without an admin token, 403 for an admin who is not the operator', async (m, u) => {
    const { app, calls, costs } = appWith();
    expect((await request(app)[m](u).send({ cost_cents: 5 })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', 'Bearer garbage').send({ cost_cents: 5 })).status).toBe(401);
    expect((await request(app)[m](u).set('Authorization', NOT_OPERATOR).send({ cost_cents: 5 })).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(costs.get(SRC)).toBe(0);
  });
});

describe('GET /api/admin/connect/card-performance', () => {
  it('defaults to 30 days, every source, and answers the declared contract, never cached', async () => {
    const { app, calls } = appWith();
    const res = await request(app).get(URL).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(CardPerformanceResponse.safeParse(res.body).success).toBe(true);
    expect(calls).toEqual([{ days: 30, scope: { sourceId: null } }]);
    expect(res.body).toMatchObject({ window: { days: 30 }, scope: { source: null }, excluded: { internal_sessions: 2, scanner_sessions: 3 } });
  });

  it('SP2.3: answers the per-pack and per-partner rows and the pack and partner columns, inside the validated contract', async () => {
    const { app } = appWith();
    const res = await request(app).get(URL).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(CardPerformanceResponse.safeParse(res.body).success).toBe(true);
    expect(res.body.packs).toEqual([{ pack_slug: 'sample-pack', industry: 'Sample industry', sources: 1, visits: 0, demos_tried: 0, contacts: 0, leads: 0, customers: 0, revenue_cents: null }]);
    expect(res.body.partners).toEqual([{ profile_id: PROFILE, name: 'Sample Partner', pack_slug: 'sample-pack', source_slug: 'partner-sample-pack-a1b2c3d4',
      visits: 0, demos_tried: 0, contacts: 0, leads: 0, customers: 0, commission_owed_cents: 1234 }]);
    expect(res.body.sources.find((s: { slug: string }) => s.slug === 'partner-sample-pack-a1b2c3d4')).toMatchObject({ pack_slug: 'sample-pack', partner_profile_id: PROFILE });
    expect(res.body.sources.find((s: { slug: string }) => s.slug === 'printed-card')).toMatchObject({ pack_slug: null, partner_profile_id: null });
  });

  it('SP2.3: scoped to the card source, the partner row and the pack row (no source, no activity) drop out', async () => {
    const { app } = appWith();
    const res = await request(app).get(`${URL}?source=printed-card`).set('Authorization', ALI);
    expect(res.status).toBe(200);
    expect(res.body.packs).toEqual([]);
    expect(res.body.partners).toEqual([]);
  });

  it.each(['7', '90'])('days=%s is passed through', async (days) => {
    const { app, calls } = appWith();
    expect((await request(app).get(`${URL}?days=${days}`).set('Authorization', ALI)).status).toBe(200);
    expect(calls[0].days).toBe(Number(days));
  });

  it.each([
    ['days=5', '?days=5'], ['days=0', '?days=0'], ['days=abc', '?days=abc'], ['a repeated days', '?days=7&days=30'],
    ['an unknown parameter', '?days=7&owner=ram'], ['a malformed source', '?source=DROP%20TABLE'],
  ])('400 for %s, and nothing is read', async (_label, qs) => {
    const { app, calls } = appWith();
    expect((await request(app).get(`${URL}${qs}`).set('Authorization', ALI)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('source=<slug> scopes the read to that source; a slug no source has is a 400', async () => {
    const { app, calls } = appWith();
    const ok = await request(app).get(`${URL}?source=printed-card`).set('Authorization', ALI);
    expect(ok.status).toBe(200);
    expect(ok.body.scope).toEqual({ source: 'printed-card' });
    expect(calls).toEqual([{ days: 30, scope: { sourceId: SRC } }]);
    const bad = await request(app).get(`${URL}?source=no-such-event`).set('Authorization', ALI);
    expect(bad.status).toBe(400);
    expect(bad.body.error_class).toBe('UnknownSource');
    expect(calls).toHaveLength(1);
  });

  it('a store failure is a logged 500 with a plain sentence', async () => {
    const { app, store } = appWith();
    store.load = async () => { throw Object.assign(new Error('canceling statement due to statement timeout'), { name: 'SequelizeDatabaseError' }); };
    const res = await request(app).get(URL).set('Authorization', ALI);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/statement/);
  });
});

describe('PATCH /api/admin/connect/sources/:id/cost', () => {
  it.each([
    ['a negative cost', { cost_cents: -1 }], ['a fraction', { cost_cents: 12.5 }], ['a string', { cost_cents: '500' }],
    ['no cost', {}], ['an extra field', { cost_cents: 5, note: 'x' }], ['an absurd cost', { cost_cents: 1_000_000_001 }],
  ])('400 for %s, and nothing is written', async (_label, body) => {
    const { app, costs } = appWith();
    expect((await request(app).patch(COST).set('Authorization', ALI).send(body)).status).toBe(400);
    expect(costs.get(SRC)).toBe(0);
  });

  it('400 for a malformed id, 404 for an unknown source', async () => {
    const { app } = appWith();
    expect((await request(app).patch('/api/admin/connect/sources/not-a-uuid/cost').set('Authorization', ALI).send({ cost_cents: 5 })).status).toBe(400);
    expect((await request(app).patch('/api/admin/connect/sources/0f1e0000-0000-4000-8000-0000000000ff/cost').set('Authorization', ALI).send({ cost_cents: 5 })).status).toBe(404);
  });

  it('sets the cost; the same call twice is the same end state; the report then shows it', async () => {
    const { app, costs } = appWith();
    for (let i = 0; i < 2; i += 1) {
      const res = await request(app).patch(COST).set('Authorization', ALI).send({ cost_cents: 35000 });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ source_id: SRC, cost_cents: 35000 });
    }
    expect(costs.get(SRC)).toBe(35000);
    const report = await request(app).get(URL).set('Authorization', ALI);
    expect(report.body.sources[0]).toMatchObject({ slug: 'printed-card', cost_cents: 35000, roi_status: 'no_revenue' });
  });
});
