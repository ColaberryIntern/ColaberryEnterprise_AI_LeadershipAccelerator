/**
 * MK1.1 (CC-20261206-ab28): the service catalog routes through the REAL requireSection guard (not mocked). With no
 * login every route answers 401, with a bad token 401, with a login lacking the program section 403, and in none of
 * those cases does a service function or the tenant lookup run. A source-text check proves a guard is written; this
 * proves it actually stops the request.
 */
jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const svc = {
  createServiceOffering: jest.fn(), updateServiceOffering: jest.fn(), retireServiceOffering: jest.fn(),
  markGrowthServiceOffering: jest.fn(), listServiceOfferings: jest.fn(),
};
jest.mock('../../../services/factory/serviceCatalog', () => ({
  ...svc,
  ServiceOfferingNotFoundError: class extends Error {},
  ServicePricingError: class extends Error {},
}));
const lookup = jest.fn();
jest.mock('../../../scripts/lib/factoryDemoContainer', () => ({ lookupGovContractsContainer: (...a: unknown[]) => lookup(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../factoryServiceRoutes';

const app = express();
app.use(express.json());
app.use(router);
const verify = jwt.verify as unknown as jest.Mock;
const ID = '11111111-1111-4111-8111-111111111111';

const ROUTES: Array<[string, 'get' | 'post' | 'patch', string]> = [
  ['list', 'get', '/api/admin/factory/services'],
  ['create', 'post', '/api/admin/factory/services'],
  ['update', 'patch', `/api/admin/factory/services/${ID}`],
  ['retire', 'post', `/api/admin/factory/services/${ID}/retire`],
  ['growth', 'post', `/api/admin/factory/services/${ID}/growth`],
];

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

describe('service catalog routes refuse unauthenticated callers (real requireSection)', () => {
  it.each(ROUTES)('%s: no Authorization header -> 401', async (_n, verb, url) => {
    const res = await request(app)[verb](url).send({ name: 'x' });
    expect(res.status).toBe(401);
  });

  it.each(ROUTES)('%s: an invalid token -> 401', async (_n, verb, url) => {
    verify.mockImplementation(() => { throw new Error('jwt malformed'); });
    const res = await request(app)[verb](url).set('Authorization', 'Bearer bad').send({ name: 'x' });
    expect(res.status).toBe(401);
  });

  it.each(ROUTES)('%s: a valid login WITHOUT the program section (sales) -> 403', async (_n, verb, url) => {
    verify.mockReturnValue({ id: 'u1', email: 'rep@example.com', role: 'sales' });
    const res = await request(app)[verb](url).set('Authorization', 'Bearer ok').send({ name: 'x' });
    expect(res.status).toBe(403);
  });

  it.each(ROUTES)('%s: a non-Bearer scheme -> 401', async (_n, verb, url) => {
    const res = await request(app)[verb](url).set('Authorization', 'Basic abc').send({ name: 'x' });
    expect(res.status).toBe(401);
    expect(verify).not.toHaveBeenCalled();
  });
});
