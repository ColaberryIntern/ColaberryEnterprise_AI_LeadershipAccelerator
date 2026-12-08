/**
 * GV1.1 Check now: auth through the REAL requireSection('program') (the sibling govCheckNowRoutes.test.ts mocks it to test
 * the handler). 401 with no token or a bad one, 403 for a staff role without `program` (gov_proposals included: Sharath
 * reads results in his own section, he does not start checks), and the service is never reached on either.
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockStart = jest.fn();
const mockStatus = jest.fn();
jest.mock('../../../services/factory/govCheckNow', () => {
  const actual = jest.requireActual('../../../services/factory/govCheckNow');
  return { ...actual, startCheckNow: (...a: unknown[]) => mockStart(...a), checkStatus: (...a: unknown[]) => mockStatus(...a) };
});
jest.mock('../../../scripts/lib/factoryDemoContainer', () => ({ lookupGovContractsContainer: async () => ({ tenant: { id: 't1' }, org: { id: 'o1' } }) }));
jest.mock('../../../config/database', () => ({ sequelize: { fake: true } }));

import router from '../govCheckNowRoutes';
import { env } from '../../../config/env';

const app = express();
app.use(express.json());
app.use(router);
const KEY = 'gws:11111111-2222-4333-8444-555555555555';
const URL = '/api/admin/factory/qualification-check-now';
const token = (mgmtRole: string | null, role = 'staff'): string =>
  jwt.sign({ id: 'test-admin', email: 'test@example.test', role, ...(mgmtRole ? { mgmt_role: mgmtRole } : {}) }, env.jwtSecret, { expiresIn: '5m' });

beforeEach(() => {
  jest.clearAllMocks();
  mockStart.mockResolvedValue([{ key: KEY, state: 'started' }]);
  mockStatus.mockResolvedValue([]);
});

describe.each([
  ['POST', () => request(app).post(URL).send({ keys: [KEY] })],
  ['GET', () => request(app).get(`${URL}?keys=${encodeURIComponent(KEY)}`)],
] as const)('%s check-now, real requireSection', (_m, call) => {
  it('401: no token', async () => {
    expect((await call()).status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled(); expect(mockStatus).not.toHaveBeenCalled();
  });
  it('401: a token signed with another secret', async () => {
    const forged = jwt.sign({ id: 'x', email: 'x@y.z', role: 'admin' }, 'not-the-secret');
    expect((await call().set('Authorization', `Bearer ${forged}`)).status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled(); expect(mockStatus).not.toHaveBeenCalled();
  });
  it('403: signed in, but no program section (revenue, gov_proposals)', async () => {
    for (const role of ['revenue', 'gov_proposals']) {
      const r = await call().set('Authorization', `Bearer ${token(role)}`);
      expect(r.status).toBe(403);
    }
    expect(mockStart).not.toHaveBeenCalled(); expect(mockStatus).not.toHaveBeenCalled();
  });
  it('positive control: a program holder reaches the handler', async () => {
    const r = await call().set('Authorization', `Bearer ${token('curriculum')}`);
    expect([200, 202]).toContain(r.status);
  });
});
