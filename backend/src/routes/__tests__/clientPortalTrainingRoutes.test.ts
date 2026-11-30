/**
 * EP3.2 client training routes (services mocked, real access middleware): 401 / 403 / 404-off; everyone reads; only a
 * portal admin invites (viewer and contributor 403); a keyless or bad email 400; refusals keep their status; the company
 * and the inviter come from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockInvite = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientTraining', () => ({ clientTrainingScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientTrainingWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientTrainingWrites');
  return { ...real, requestTrainingInvite: (...a: unknown[]) => mockInvite(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalTrainingRoutes';
import { TrainingRefused } from '../../services/clientPortal/trainingShared';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const T = '/api/portal/client/training';
const INV = `${T}/invites`;
const BODY = { email: 'dana@client.test', clientKey: 't-1' };

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ seats: 5, seatsUsed: 2, learners: [], waiting: [], canInvite: true, trainingUrl: '/portal/today' });
  mockInvite.mockResolvedValue({ status: 'sent', created: true });
});

describe('EP3.2 client training routes', () => {
  const all = () => [() => request(app).get(T), () => request(app).post(INV).send(BODY)];

  it('401 / 403 outside a company / 404 while off; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    expect(mockScreen).not.toHaveBeenCalled();
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it('viewer and contributor read but cannot invite; the owner (admin) invites for the session company', async () => {
    for (const role of ['viewer', 'contributor'] as const) {
      jest.clearAllMocks(); open(role);
      expect((await request(app).get(T).set('Authorization', as(role))).status).toBe(200);
      expect((await request(app).post(INV).set('Authorization', as(role)).send(BODY)).status).toBe(403);
    }
    expect(mockInvite).not.toHaveBeenCalled();
    jest.clearAllMocks(); open('owner');
    expect((await request(app).post(`${INV}?org_id=other`).set('Authorization', as('o')).send(BODY)).status).toBe(200);
    expect(mockInvite).toHaveBeenCalledWith('org-1', 'o', BODY);
  });

  it('a keyless or bad email 400; refusals keep their status; anything else 500; no-store', async () => {
    open('owner');
    expect((await request(app).post(INV).set('Authorization', as('o')).send({ email: 'dana@client.test' })).status).toBe(400);
    expect((await request(app).post(INV).set('Authorization', as('o')).send({ ...BODY, email: 'nope' })).status).toBe(400);
    mockInvite.mockRejectedValueOnce(new TrainingRefused('already learning', 409));
    expect((await request(app).post(INV).set('Authorization', as('o')).send(BODY)).status).toBe(409);
    mockScreen.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(T).set('Authorization', as('o'))).status).toBe(500);
    expect((await request(app).get(T).set('Authorization', as('o'))).headers['cache-control']).toBe('no-store');
  });
});
