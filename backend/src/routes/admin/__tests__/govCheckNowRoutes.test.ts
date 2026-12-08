/**
 * GV1.1 Check now routes: program-section gated, tenant-scoped through the gov container (503 when unconfigured),
 * keys validated before any service runs (400), service results passed through.
 */
import fs from 'fs';
import path from 'path';
import express from 'express';
import request from 'supertest';

const requireSection = jest.fn((_s: string) => (req: any, _res: any, next: any) => { req.admin = { email: 'ali@colaberry.com' }; next(); });
jest.mock('../../../middlewares/authMiddleware', () => ({ requireSection: (s: string) => requireSection(s) }));
const lookupGovContractsContainer = jest.fn();
jest.mock('../../../scripts/lib/factoryDemoContainer', () => ({ lookupGovContractsContainer: () => lookupGovContractsContainer() }));
const startCheckNow = jest.fn();
const checkStatus = jest.fn();
jest.mock('../../../services/factory/govCheckNow', () => {
  const actual = jest.requireActual('../../../services/factory/govCheckNow');
  return { ...actual, startCheckNow: (...a: any[]) => startCheckNow(...a), checkStatus: (...a: any[]) => checkStatus(...a) };
});

import router from '../govCheckNowRoutes';

const app = express();
app.use(express.json());
app.use(router);
const KEY = 'gws:11111111-2222-4333-8444-555555555555';
const URL = '/api/admin/factory/qualification-check-now';

beforeEach(() => {
  jest.clearAllMocks();
  lookupGovContractsContainer.mockResolvedValue({ tenant: { id: 't1' }, org: { id: 'o1' } });
});

describe('POST check-now', () => {
  it('202 with the per-bid start states', async () => {
    startCheckNow.mockResolvedValue([{ key: KEY, state: 'started' }]);
    const r = await request(app).post(URL).send({ keys: [KEY] });
    expect(r.status).toBe(202);
    expect(r.body.results[0].state).toBe('started');
    expect(startCheckNow).toHaveBeenCalledWith('t1', [KEY]);
  });
  it('400 on empty, malformed, extra fields, or 51 keys; nothing runs', async () => {
    for (const body of [{}, { keys: [] }, { keys: ['gws:bad'] }, { keys: [KEY], extra: 1 }, { keys: Array.from({ length: 51 }, () => KEY) }]) {
      expect((await request(app).post(URL).send(body)).status).toBe(400);
    }
    expect(startCheckNow).not.toHaveBeenCalled();
  });
  it('503 when the gov workspace is not configured', async () => {
    lookupGovContractsContainer.mockResolvedValue(null);
    expect((await request(app).post(URL).send({ keys: [KEY] })).status).toBe(503);
  });
  it('500 (logged) when the service throws', async () => {
    startCheckNow.mockRejectedValue(new TypeError('boom'));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await request(app).post(URL).send({ keys: [KEY] })).status).toBe(500);
    expect(spy.mock.calls[0][0]).toMatch(/"error_class":"TypeError"/);
    spy.mockRestore();
  });
});

describe('GET check-now', () => {
  it('200 with bands', async () => {
    checkStatus.mockResolvedValue([{ key: KEY, band: 'recommended', label: 'Recommended', reasons: ['x'] }]);
    const r = await request(app).get(URL).query({ keys: KEY });
    expect(r.status).toBe(200);
    expect(r.body.results[0].band).toBe('recommended');
  });
  it('400 without keys', async () => { expect((await request(app).get(URL)).status).toBe(400); });
});

it('both routes are behind the program section (source check)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'govCheckNowRoutes.ts'), 'utf8');
  const routes = src.match(/router\.(get|post)\([^\n]+/g) ?? [];
  expect(routes).toHaveLength(2);
  for (const line of routes) expect(line).toMatch(/requireSection\('program'\)/);
});
