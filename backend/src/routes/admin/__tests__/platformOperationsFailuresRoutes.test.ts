/**
 * GET /api/admin/system/operations/failures: who may read it, what it rejects, and that it
 * stays view-only.
 *
 * The request behind it (BC 10587657626) asked for view-only access for the `platform` role.
 * So the cases that matter are: the platform role reads it; a role without `system` does not;
 * nobody signed out does; malformed input never reaches the service; a failed read is a 503,
 * never an empty "nothing broke" list; and the router registers no write method at all.
 */
import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockGetFailuresPage = jest.fn();
jest.mock('../../../services/platformOperations/failuresService', () => ({
  getFailuresPage: (...a: unknown[]) => mockGetFailuresPage(...a),
  DEFAULT_FAILURE_DAYS: 30,
  DEFAULT_FAILURE_LIMIT: 100,
}));
jest.mock('../../../services/platformOperations/fleetService', () => ({
  getFleetPanels: jest.fn(),
  DEFAULT_LOOKBACK_DAYS: 30,
  DEFAULT_WINDOW_HOURS: 24,
}));
jest.mock('../../../config/database', () => ({ sequelize: { fake: true } }));

import platformOperationsRoutes from '../platformOperationsRoutes';
import { env } from '../../../config/env';

const ROUTE = '/api/admin/system/operations/failures';

function tokenFor(mgmtRole: string | null, role = 'staff'): string {
  const payload: Record<string, unknown> = { id: 'test-admin', email: 'test@example.test', role };
  if (mgmtRole) payload.mgmt_role = mgmtRole;
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '5m' });
}

function app(): Express {
  const a = express();
  a.use(platformOperationsRoutes);
  return a;
}

const PAGE = {
  generated_at: '2026-12-13T18:00:00.000Z', days: 30, source: 'all', limit: 100,
  counts: { agent_run: 0, dead_letter: 0, campaign_error: 0 }, items: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetFailuresPage.mockResolvedValue(PAGE);
});

describe('GET /api/admin/system/operations/failures', () => {
  it('lets the platform role read it, with the default bounds', async () => {
    const res = await request(app()).get(ROUTE).set('Authorization', `Bearer ${tokenFor('platform')}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PAGE);
    expect(mockGetFailuresPage).toHaveBeenCalledWith({ days: 30, source: 'all', limit: 100 });
  });

  it('passes a valid filter through', async () => {
    const res = await request(app())
      .get(`${ROUTE}?days=7&source=dead_letter&limit=20`)
      .set('Authorization', `Bearer ${tokenFor('platform')}`);
    expect(res.status).toBe(200);
    expect(mockGetFailuresPage).toHaveBeenCalledWith({ days: 7, source: 'dead_letter', limit: 20 });
  });

  it('refuses a signed-out caller', async () => {
    const res = await request(app()).get(ROUTE);
    expect(res.status).toBe(401);
    expect(mockGetFailuresPage).not.toHaveBeenCalled();
  });

  it('refuses a management role that does not hold the system section', async () => {
    const res = await request(app()).get(ROUTE).set('Authorization', `Bearer ${tokenFor('revenue')}`);
    expect(res.status).toBe(403);
    expect(mockGetFailuresPage).not.toHaveBeenCalled();
  });

  it.each([
    ['days=0'], ['days=91'], ['days=abc'], ['limit=0'], ['limit=201'], ['source=everything'],
    ["source=all'%20OR%201=1"],
  ])('rejects %s with 400 before the service runs', async (qs) => {
    const res = await request(app()).get(`${ROUTE}?${qs}`).set('Authorization', `Bearer ${tokenFor('platform')}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_query');
    expect(mockGetFailuresPage).not.toHaveBeenCalled();
  });

  it('accepts the boundary values', async () => {
    for (const qs of ['days=1&limit=1', 'days=90&limit=200']) {
      const res = await request(app()).get(`${ROUTE}?${qs}`).set('Authorization', `Bearer ${tokenFor('platform')}`);
      expect(res.status).toBe(200);
    }
  });

  it('says the read failed rather than returning an empty list', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetFailuresPage.mockRejectedValue(new TypeError('connection reset'));
    const res = await request(app()).get(ROUTE).set('Authorization', `Bearer ${tokenFor('platform')}`);
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ code: 'failures_unavailable', error_class: 'TypeError' });
    expect(res.body.items).toBeUndefined();
    spy.mockRestore();
  });
});

describe('the Platform Operations router is read-only', () => {
  it('registers only GET routes, each behind a guard', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Express does not type its stack
    const stack = (platformOperationsRoutes as any).stack as Array<any>;
    const routes = stack.filter((l) => l.route).map((l) => ({
      path: l.route.path as string,
      methods: Object.keys(l.route.methods),
      handlers: l.route.stack.length as number,
    }));
    expect(routes.map((r) => r.path)).toEqual(expect.arrayContaining([ROUTE]));
    for (const r of routes) {
      expect(r.methods).toEqual(['get']);
      expect(r.handlers).toBeGreaterThanOrEqual(2);
    }
  });
});
