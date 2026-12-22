/**
 * GET /api/admin/system/operations/fleet/new-since (board request 3c247412): who may read it, what it
 * rejects, and that a failed read is a 503 rather than an empty "nothing changed" panel.
 */
import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockNewSince = jest.fn();
jest.mock('../../../services/platformOperations/coverageWatch/coverageWatchJob', () => ({
  getCoverageNewSince: (...a: unknown[]) => mockNewSince(...a),
  MAX_LOOKBACK_DAYS: 400,
}));
jest.mock('../../../services/platformOperations/failuresService', () => ({ getFailuresPage: jest.fn(), DEFAULT_FAILURE_DAYS: 30, DEFAULT_FAILURE_LIMIT: 100 }));
jest.mock('../../../services/platformOperations/fleetService', () => ({ getFleetPanels: jest.fn(), DEFAULT_LOOKBACK_DAYS: 30, DEFAULT_WINDOW_HOURS: 24 }));
jest.mock('../../../config/database', () => ({ sequelize: { fake: true } }));

import platformOperationsRoutes from '../platformOperationsRoutes';
import { env } from '../../../config/env';
import { addDays, centralDate } from '../../../services/platformOperations/coverageWatch/coverageWatchRules';

const ROUTE = '/api/admin/system/operations/fleet/new-since';
const today = centralDate(new Date());

function tokenFor(mgmtRole: string | null): string {
  const payload: Record<string, unknown> = { id: 'test-admin', email: 'test@example.test', role: 'staff' };
  if (mgmtRole) payload.mgmt_role = mgmtRole;
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '5m' });
}
const app = (): Express => express().use(platformOperationsRoutes);
const asPlatform = (url: string) => request(app()).get(url).set('Authorization', `Bearer ${tokenFor('platform')}`);

beforeEach(() => {
  jest.clearAllMocks();
  mockNewSince.mockResolvedValue({ since: 'x', new_unwatched: [] });
});

it('defaults to seven days ago for the platform role', async () => {
  const res = await asPlatform(ROUTE);
  expect(res.status).toBe(200);
  expect(mockNewSince).toHaveBeenCalledWith(addDays(today, -7));
});

it('passes a chosen date through, including today and the oldest allowed day', async () => {
  for (const d of [today, addDays(today, -400)]) {
    expect((await asPlatform(`${ROUTE}?since=${d}`)).status).toBe(200);
    expect(mockNewSince).toHaveBeenLastCalledWith(d);
  }
});

it('rejects a malformed, impossible, future or too-old date before the service sees it', async () => {
  for (const d of ['yesterday', '2026-02-30', addDays(today, 1), addDays(today, -401), "2026-01-01'--"]) {
    expect((await asPlatform(`${ROUTE}?since=${encodeURIComponent(d)}`)).status).toBe(400);
  }
  expect(mockNewSince).not.toHaveBeenCalled();
});

it('refuses a signed-out caller and a role without the system section', async () => {
  expect((await request(app()).get(ROUTE)).status).toBe(401);
  expect((await request(app()).get(ROUTE).set('Authorization', `Bearer ${tokenFor('revenue')}`)).status).toBe(403);
  expect(mockNewSince).not.toHaveBeenCalled();
});

it('says the read failed rather than returning an empty panel', async () => {
  mockNewSince.mockRejectedValue(new Error('db down'));
  const res = await asPlatform(ROUTE);
  expect(res.status).toBe(503);
  expect(res.body.code).toBe('coverage_unavailable');
});
