/**
 * EP2.4 client Decision routes (services mocked, real access middleware): 401 / 403 outside a company / 404 while off;
 * everyone reads; a viewer cannot answer (403); a contributor answers; malformed id or answer 400; a second answer
 * keeps its 409; the company and the person always come from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockAnswer = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientDecisions', () => ({ clientDecisionScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientDecisionWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientDecisionWrites');
  return { ...real, answerDecision: (...a: unknown[]) => mockAnswer(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalDecisionRoutes';
import { DecisionRefused } from '../../services/clientPortal/decisionShared';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const DID = '11111111-2222-4333-8444-555555555555';
const D = '/api/portal/client/decisions';
const ANSWER = `${D}/${DID}/answer`;

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ waiting: [], log: [], canAnswer: true });
  mockAnswer.mockResolvedValue({ answer: 'yes', answeredAt: '2026-11-30T00:00:00.000Z' });
});

describe('EP2.4 client Decision routes', () => {
  const all = () => [() => request(app).get(D), () => request(app).post(ANSWER).send({ answer: 'yes' })];

  it('401 / 403 outside a company / 404 while the switch is off; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    expect(mockScreen).not.toHaveBeenCalled();
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('a viewer reads but cannot answer; a contributor answers for the session company and person', async () => {
    open('viewer');
    expect((await request(app).get(D).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(ANSWER).set('Authorization', as('v')).send({ answer: 'yes' })).status).toBe(403);
    expect(mockAnswer).not.toHaveBeenCalled();
    jest.clearAllMocks(); open('contributor');
    expect((await request(app).post(`${ANSWER}?org_id=other`).set('Authorization', as('c')).send({ answer: 'no' })).status).toBe(200);
    expect(mockAnswer).toHaveBeenCalledWith('org-1', 'c', DID, { answer: 'no' });
  });

  it('malformed id or answer 400; a second answer keeps its 409; anything else 500; no-store', async () => {
    open('owner');
    expect((await request(app).post(`${D}/nope/answer`).set('Authorization', as('o')).send({ answer: 'yes' })).status).toBe(400);
    expect((await request(app).post(ANSWER).set('Authorization', as('o')).send({ answer: 'maybe' })).status).toBe(400);
    mockAnswer.mockRejectedValueOnce(new DecisionRefused('already answered', 409));
    expect((await request(app).post(ANSWER).set('Authorization', as('o')).send({ answer: 'yes' })).status).toBe(409);
    mockScreen.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(D).set('Authorization', as('o'))).status).toBe(500);
    expect((await request(app).get(D).set('Authorization', as('o'))).headers['cache-control']).toBe('no-store');
  });
});
