/**
 * RV2.4: the Today cash routes end to end through the real section gate, the real requireAdmin,
 * requireAnyRevenueSection and Revenue section check, with real signed tokens. Only the settings
 * store and the payments source are faked.
 */
const mockStore = new Map<string, unknown>();
let mockSettingsDown = false;
jest.mock('../../../services/settingsService', () => ({
  getSetting: async (k: string) => { if (mockSettingsDown) throw new Error('ECONNREFUSED'); return mockStore.has(k) ? mockStore.get(k) : null; },
  setSetting: async (k: string, v: unknown) => { if (mockSettingsDown) throw new Error('ECONNREFUSED'); mockStore.set(k, v); },
}));
let mockPaymentsDown = false;
jest.mock('../../../services/revenuePaymentsService', () => ({
  getRevenuePayments: async () => {
    if (mockPaymentsDown) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    return { transactions: [{ id: 't1', date: new Date().toISOString(), payer_name: 'P', payer_email: 'p@example.test', type: 'membership', plan: null, amount: 199, status: 'settled', paysimple_payment_id: null, refundable: false, counted: true, enrollment_id: null, lead_id: null }] };
  },
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mgmtSectionGate, SECTION_DENIED_CODE } from '../../../middlewares/mgmtSectionGate';
import { TARGET_SETTING_KEY } from '../../../services/revenueHub/today/targetStore';
import router, { CASH_TODAY_PATH as CASH, TARGET_PATH as TARGET, cashTodayResponseSchema } from '../revenueHubTodayRoutes';

const as = (claims: object) => ({ Authorization: `Bearer ${jwt.sign({ sub: 'u1', email: 'x@example.test', role: 'admin', ...claims }, env.jwtSecret)}` });
const OWNER = { mgmt_role: 'owner' };
const ADMIN = { mgmt_role: 'admin' };
const LEGACY_ADMIN = {};
const REVENUE_ROLE = { mgmt_role: 'revenue' };
const LEADS_ONLY = { mgmt_role: 'support', mgmt_extra_sections: ['leads'] };
const NONE = { mgmt_role: 'support' };

const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(router);

beforeEach(() => {
  mockStore.clear();
  mockSettingsDown = false;
  mockPaymentsDown = false;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

const put = (who: object, body: unknown) => request(app).put(TARGET).set(as(who)).send(body as object);

describe('GET cash-today: access', () => {
  it('exposes exactly one GET and one PUT', () => {
    const routes = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack.filter((l) => l.route);
    expect(routes.map((l) => [l.route!.path, Object.keys(l.route!.methods)])).toEqual([[CASH, ['get']], [TARGET, ['put']]]);
  });
  it('401 without a token', async () => expect((await request(app).get(CASH)).status).toBe(401));
  it('403 with the section-gate body for no revenue section at all, and for leads only', async () => {
    for (const who of [NONE, LEADS_ONLY]) {
      const r = await request(app).get(CASH).set(as(who));
      expect(r.status).toBe(403);
      expect(r.body.code).toBe(SECTION_DENIED_CODE);
    }
  });
  it('revenue role reads it but may not edit; owner, admin and a legacy admin may edit', async () => {
    expect((await request(app).get(CASH).set(as(REVENUE_ROLE))).body.mayEdit).toBe(false);
    for (const who of [OWNER, ADMIN, LEGACY_ADMIN]) expect((await request(app).get(CASH).set(as(who))).body.mayEdit).toBe(true);
  });
  it('an agent acting through an owner session may not edit', async () => {
    expect((await request(app).get(CASH).set(as(OWNER)).set('x-ops-actor', 'agent')).body.mayEdit).toBe(false);
  });
  it('any query parameter is 400', async () => expect((await request(app).get(`${CASH}?brand=x`).set(as(OWNER))).status).toBe(400));
});

describe('GET cash-today: body', () => {
  it('matches its contract; no target set means progress unset', async () => {
    const r = await request(app).get(CASH).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(cashTodayResponseSchema.safeParse(r.body).success).toBe(true);
    expect(r.body.progress).toEqual({ state: 'unset' });
    expect(r.body.month.collectedCents).toBe(19900);
    expect(r.headers['x-correlation-id']).toBeTruthy();
  });
  it('payments down: 500 with no internals', async () => {
    mockPaymentsDown = true;
    const r = await request(app).get(CASH).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toMatch(/ECONNREFUSED/);
  });
  it('settings down: 200, the target marked unavailable', async () => {
    mockSettingsDown = true;
    const r = await request(app).get(CASH).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ targetUnavailable: true, targetDollars: null });
  });
});

describe('PUT target', () => {
  it('owner sets it, reads it back, sets the same again, clears it', async () => {
    expect((await put(OWNER, { dollars: 75000 })).body).toEqual({ targetDollars: 75000 });
    expect((await request(app).get(CASH).set(as(OWNER))).body).toMatchObject({ targetDollars: 75000, progress: { state: 'short' } });
    expect((await put(OWNER, { dollars: 75000 })).status).toBe(200);
    expect(mockStore.get(TARGET_SETTING_KEY)).toEqual({ dollars: 75000 });
    expect((await put(ADMIN, { dollars: null })).body).toEqual({ targetDollars: null });
    // Never a bare null: system_settings.value is JSONB NOT NULL (targetStore.realModel.test.ts).
    expect(mockStore.get(TARGET_SETTING_KEY)).toEqual({ dollars: null });
    expect((await request(app).get(CASH).set(as(OWNER))).body).toMatchObject({ targetDollars: null, progress: { state: 'unset' } });
  });
  it('target met once net reaches it', async () => {
    await put(OWNER, { dollars: 100 });
    expect((await request(app).get(CASH).set(as(OWNER))).body.progress.state).toBe('met');
  });
  it('a negative, fractional, string, oversized or malformed target is 400 and changes nothing', async () => {
    for (const body of [{ dollars: -1 }, { dollars: 1.5 }, { dollars: '75000' }, { dollars: 100_000_001 }, {}, { dollars: 1, extra: true }, [75000]]) {
      expect((await put(OWNER, body)).status).toBe(400);
    }
    expect(mockStore.has(TARGET_SETTING_KEY)).toBe(false);
  });
  it('the boundaries 0 and 100,000,000 are accepted', async () => {
    expect((await put(OWNER, { dollars: 0 })).status).toBe(200);
    expect((await put(OWNER, { dollars: 100_000_000 })).status).toBe(200);
  });
  it('a non-owner revenue role gets 403 and changes nothing; leads only and none get the gate 403', async () => {
    const r = await put(REVENUE_ROLE, { dollars: 1 });
    expect(r.status).toBe(403);
    expect(r.body.code).toBeUndefined();
    for (const who of [LEADS_ONLY, NONE]) expect((await put(who, { dollars: 1 })).body.code).toBe(SECTION_DENIED_CODE);
    expect(mockStore.has(TARGET_SETTING_KEY)).toBe(false);
  });
  it('an agent through an owner session gets 403', async () => {
    expect((await request(app).put(TARGET).set(as(OWNER)).set('x-ops-actor', 'agent').send({ dollars: 1 })).status).toBe(403);
  });
  it('401 without a token', async () => expect((await request(app).put(TARGET).send({ dollars: 1 })).status).toBe(401));
  it('settings down on write: 500, nothing changed', async () => {
    mockSettingsDown = true;
    const r = await put(OWNER, { dollars: 5 });
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/Reload to see the current value/);
  });
});
