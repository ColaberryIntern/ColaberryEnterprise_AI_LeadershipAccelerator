/**
 * RV2.1: GET /api/admin/revenue-hub/summary end to end through the real section gate, the real
 * requireAdmin and requireAnyRevenueSection, with real signed tokens. Only the eight sources are faked.
 */
const mockDown = new Set<string>();
jest.mock('../../../services/revenueHub/revenueHubSources', () => {
  const values: Record<string, Record<string, number>> = {
    visitors: { visitors30d: 1200 }, leads: { leadsTotal: 340 }, queue: { queuePending: 26 },
    pipeline: { pipelineOpen: 41, pipelineWeighted: 9_450_000 }, enterprise: { enterpriseInFlight: 6, enterpriseSigned: 2 },
    payments: { cashCollected30d: 1_234_500, cashNet30d: 1_190_000 }, subscriptions: { mrr: 606_800, activeSubscribers: 57 },
    booked: { bookedAnnualized: 7_281_600 },
  };
  const SOURCES = Object.fromEntries(Object.keys(values).map((k) => [k, async () => {
    if (mockDown.has(k)) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    return values[k];
  }]));
  return { SOURCES };
});

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../../config/env';
import { mgmtSectionGate, pathToSection, SECTION_DENIED_CODE } from '../../../middlewares/mgmtSectionGate';
import * as summaryModule from '../../../services/revenueHub/revenueHubSummary';
import { FIELD_KEYS } from '../../../services/revenueHub/revenueHubFields';
import router, { REVENUE_HUB_SUMMARY_PATH as PATH, summaryResponseSchema } from '../revenueHubRoutes';

const as = (claims: object) => ({ Authorization: `Bearer ${jwt.sign({ sub: 'u1', email: 'x@example.test', role: 'admin', ...claims }, env.jwtSecret)}` });
const OWNER = { mgmt_role: 'owner' };
const REVENUE_ROLE = { mgmt_role: 'revenue' };
const LEADS_ONLY = { mgmt_role: 'support', mgmt_extra_sections: ['leads'] };
const QUEUE_ONLY = { mgmt_role: 'support', mgmt_extra_sections: ['lead_queue'] };
const NONE = { mgmt_role: 'support' };

const app = express();
app.use(mgmtSectionGate);
app.use(router);

let logSpy: jest.SpyInstance;
beforeEach(() => {
  mockDown.clear();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('GET /api/admin/revenue-hub/summary: access', () => {
  it('exposes exactly one route, and it is a GET', () => {
    const routes = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack.filter((l) => l.route);
    expect(routes.map((l) => [l.route!.path, Object.keys(l.route!.methods)])).toEqual([[PATH, ['get']]]);
  });

  it('is not mapped to one section in the gate (it serves three), so the route does the check', () => {
    expect(pathToSection(PATH)).toBeNull();
  });

  it('401 without a token, and with a bad one', async () => {
    expect((await request(app).get(PATH)).status).toBe(401);
    expect((await request(app).get(PATH).set({ Authorization: 'Bearer not-a-token' })).status).toBe(401);
  });

  it('403 with the gate\'s own body for a staff role holding none of revenue, leads or lead_queue', async () => {
    const res = await request(app).get(PATH).set(as(NONE));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(SECTION_DENIED_CODE);
  });

  it('403 for the legacy sales role, which requireAdmin refuses first (spec order: requireAdmin, then the section check)', async () => {
    expect((await request(app).get(PATH).set(as({ role: 'sales' }))).status).toBe(403);
  });

  it.each([
    ['owner', OWNER, [...FIELD_KEYS]],
    ['revenue role (no lead_queue)', REVENUE_ROLE, FIELD_KEYS.filter((k) => k !== 'queuePending')],
    ['leads only', LEADS_ONLY, ['leadsTotal', 'pipelineOpen', 'pipelineWeighted']],
    ['lead_queue only', QUEUE_ONLY, ['queuePending']],
  ])('%s gets exactly the fields its sections cover', async (_name, claims, keys) => {
    const res = await request(app).get(PATH).set(as(claims));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.fields)).toEqual(keys);
  });

  it('sections come from the token: a query asking for more is refused, not obeyed', async () => {
    const res = await request(app).get(`${PATH}?sections=revenue`).set(as(LEADS_ONLY));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/admin/revenue-hub/summary: body', () => {
  it('matches its declared contract and echoes the correlation id', async () => {
    const res = await request(app).get(PATH).set(as(OWNER)).set('X-Correlation-ID', 'corr-123');
    expect(summaryResponseSchema.safeParse(res.body).success).toBe(true);
    expect(res.headers['x-correlation-id']).toBe('corr-123');
    expect(res.body.fields.mrr).toMatchObject({ value: 606_800, unit: 'usd_cents' });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('"correlation_id":"corr-123"'));
  });

  it('a source down: 200, that field not measured, the rest present', async () => {
    mockDown.add('payments');
    const res = await request(app).get(PATH).set(as(OWNER));
    expect(res.status).toBe(200);
    expect(res.body.fields.cashNet30d).toEqual({ notMeasured: 'Source unavailable (UpstreamUnavailable)' });
    expect(res.body.fields.leadsTotal.value).toBe(340);
  });

  it.each([['brand=colaberry-training', 200], ['brand=', 200], ['brand=Colaberry', 400], ['brand=x&brand=y', 400], ['window=90', 400]])(
    '?%s gives %i', async (qs, status) => {
      expect((await request(app).get(`${PATH}?${qs}`).set(as(OWNER))).status).toBe(status);
    });

  it('a brand reports which fields it could not scope', async () => {
    const res = await request(app).get(`${PATH}?brand=colaberry-training`).set(as(OWNER));
    expect(res.body.brand).toBe('colaberry-training');
    expect(res.body.unscoped).toEqual(['leadsTotal', 'queuePending', 'pipelineOpen', 'pipelineWeighted']);
  });

  it('the same request twice gives the same body except pulledAt', async () => {
    const strip = (b: unknown) => JSON.parse(JSON.stringify(b, (k, v) => (k === 'pulledAt' ? undefined : v)));
    const a = await request(app).get(PATH).set(as(OWNER));
    const b = await request(app).get(PATH).set(as(OWNER));
    expect(strip(b.body)).toEqual(strip(a.body));
  });

  it('500 with a plain message, no internals, when the composer itself throws', async () => {
    jest.spyOn(summaryModule, 'buildRevenueHubSummary').mockRejectedValue(new Error('secret internals'));
    const res = await request(app).get(PATH).set(as(OWNER));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret internals');
  });

  it('outside production, a body that breaks the contract fails loud (500) instead of shipping', async () => {
    jest.spyOn(summaryModule, 'buildRevenueHubSummary').mockResolvedValue({ brand: null, fields: { mrr: { value: 'lots' } } } as never);
    const res = await request(app).get(PATH).set(as(OWNER));
    expect(res.status).toBe(500);
  });
});
