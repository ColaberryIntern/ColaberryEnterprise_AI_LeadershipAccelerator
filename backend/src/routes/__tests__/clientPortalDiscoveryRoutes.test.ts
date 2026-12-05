/**
 * EP2.1 client Discovery routes (services mocked, real access middleware): 401 / 403 outside a company / 404 while
 * off on every route; a viewer reads but cannot save or hand on; malformed ids and bodies 400; the service's
 * refusals keep their status; the company, person and role always come from the session, never the request.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockSave = jest.fn();
const mockHand = jest.fn();
let mockEngagement: () => string | null = () => null;
jest.mock('../../services/enterpriseIntake/enterpriseEngagement', () => {
  const actual = jest.requireActual('../../services/enterpriseIntake/enterpriseEngagement');
  return { ...actual, engagementForOrg: jest.fn(async () => mockEngagement()), screensForOrg: jest.fn(async () => actual.SCREENS_BY_ENGAGEMENT[mockEngagement() || 'build']) };
});
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientDiscovery', () => ({ clientDiscoveryScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientDiscoveryWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientDiscoveryWrites');
  return { ...real, saveAnswers: (...a: unknown[]) => mockSave(...a), handSection: (...a: unknown[]) => mockHand(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalDiscoveryRoutes';
import { DiscoveryRefused } from '../../services/clientPortal/discoveryShared';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const SID = '11111111-2222-4333-8444-555555555555';
const Q = '/api/portal/client/questions';
const SAVE = `${Q}/sections/${SID}/answers`;
const HAND = `${Q}/sections/${SID}/assignee`;
const answers = { answers: [{ questionId: 'bp1', answer: 'Dispatch' }] };

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ questionnaires: [], people: [] });
  mockSave.mockResolvedValue({ saved: 1, savedAt: '2026-11-30T10:00:00.000Z' });
  mockHand.mockResolvedValue({ sectionId: SID, assigneeEnrollmentId: null });
});

describe('EP2.1 client Discovery routes', () => {
  const all = () => [() => request(app).get(Q), () => request(app).put(SAVE).send(answers), () => request(app).put(HAND).send({ enrollmentId: null })];

  it('401 / 403 outside a company / 404 while the switch is off; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    for (const m of [mockScreen, mockSave, mockHand]) expect(m).not.toHaveBeenCalled();
  });

  it('a viewer reads but cannot save or hand on', async () => {
    open('viewer');
    expect((await request(app).get(Q).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).put(SAVE).set('Authorization', as('v')).send(answers)).status).toBe(403);
    expect((await request(app).put(HAND).set('Authorization', as('v')).send({ enrollmentId: null })).status).toBe(403);
    expect(mockScreen).toHaveBeenCalledWith('org-1', 'v', 'viewer');
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('company, person and role come from the session; ?org_id= and body extras change nothing', async () => {
    open('contributor');
    expect((await request(app).put(`${SAVE}?org_id=other`).set('Authorization', as('c')).send(answers)).status).toBe(200);
    expect(mockSave).toHaveBeenCalledWith('org-1', 'c', 'contributor', SID, answers);
    expect((await request(app).put(SAVE).set('Authorization', as('c')).send({ ...answers, orgId: 'other' })).status).toBe(400);
    expect((await request(app).get(`${Q}?org_id=other`).set('Authorization', as('c'))).status).toBe(200);
    expect(mockScreen).toHaveBeenCalledWith('org-1', 'c', 'contributor');
  });

  it('malformed section id or body 400; the service\'s refusals keep their status; no-store', async () => {
    open('owner');
    expect((await request(app).put(`${Q}/sections/nope/answers`).set('Authorization', as('o')).send(answers)).status).toBe(400);
    expect((await request(app).put(SAVE).set('Authorization', as('o')).send({ answers: [] })).status).toBe(400);
    expect((await request(app).put(HAND).set('Authorization', as('o')).send({ enrollmentId: 'not-a-uuid' })).status).toBe(400);
    for (const status of [403, 404, 409] as const) {
      mockSave.mockRejectedValueOnce(new DiscoveryRefused('no', status));
      expect((await request(app).put(SAVE).set('Authorization', as('o')).send(answers)).status).toBe(status);
    }
    mockSave.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).put(SAVE).set('Authorization', as('o')).send(answers)).status).toBe(500);
    const ok = await request(app).get(Q).set('Authorization', as('o'));
    expect(ok.headers['cache-control']).toBe('no-store');
  });
});
