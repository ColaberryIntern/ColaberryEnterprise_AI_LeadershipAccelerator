/**
 * The offer catalog routes through the REAL requireSection guard (not mocked). With no login every route
 * answers 401, with a bad token 401, with a login lacking the program section 403, and in none of those
 * cases does a catalog function or the tenant lookup run.
 *
 * Why this exists rather than a source-text check for the word `requireSection`: a guard can be present in
 * the file and still not stop a request (mounted after the handler, spelled with the wrong section, applied
 * to four of eight routes). This drives real HTTP through the real middleware and reads the status code.
 *
 * These routes carry PRICES. An unauthenticated caller who can PATCH an offer sets what Colaberry charges.
 */
jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const svc = {
  createOffer: jest.fn(), updateOffer: jest.fn(), listOffers: jest.fn(), getOffer: jest.fn(),
  listOfferLinks: jest.fn(), activateOffer: jest.fn(), retireOffer: jest.fn(), draftOffer: jest.fn(),
  setOfferCapabilities: jest.fn(),
};
jest.mock('../../../services/offerCatalog/commercialOfferCatalog', () => ({
  ...svc,
  CommercialOfferNotFoundError: class extends Error {},
  CommercialOfferSlugTakenError: class extends Error {},
  ServicePricingError: class extends Error {},
}));
const lookup = jest.fn();
jest.mock('../../../scripts/lib/factoryDemoContainer', () => ({ lookupGovContractsContainer: (...a: unknown[]) => lookup(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../commercialOfferRoutes';

const app = express();
app.use(express.json());
app.use(router);
const verify = jwt.verify as unknown as jest.Mock;
const ID = '11111111-1111-4111-8111-111111111111';

/** Every route the router exposes. A route missing from this list is a route nobody proved is guarded. */
const ROUTES: Array<[string, 'get' | 'post' | 'patch' | 'put', string]> = [
  ['list', 'get', '/api/admin/factory/offers'],
  ['read', 'get', `/api/admin/factory/offers/${ID}`],
  ['create', 'post', '/api/admin/factory/offers'],
  ['update', 'patch', `/api/admin/factory/offers/${ID}`],
  ['activate', 'post', `/api/admin/factory/offers/${ID}/activate`],
  ['retire', 'post', `/api/admin/factory/offers/${ID}/retire`],
  ['draft', 'post', `/api/admin/factory/offers/${ID}/draft`],
  ['capabilities', 'put', `/api/admin/factory/offers/${ID}/capabilities`],
];

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

describe('offer catalog routes refuse unauthenticated callers (real requireSection)', () => {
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

  it('covers every route the router registers, so no route escapes this file', () => {
    // Express keeps one layer per registered route. If a route is added and not listed above, this fails.
    const registered = (router as any).stack
      .filter((l: any) => l.route)
      .map((l: any) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`)
      .sort();
    const listed = ROUTES
      .map(([, verb, url]) => `${verb} ${url.replace(ID, ':id')}`)
      .sort();
    expect(registered).toEqual(listed);
  });
});
