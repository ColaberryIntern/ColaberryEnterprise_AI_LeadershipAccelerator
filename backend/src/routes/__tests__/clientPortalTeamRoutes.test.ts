/**
 * EP1.7 client team routes (services mocked): 401 / 403 / 404-off; anyone in the portal sees the team; only a
 * portal admin invites (viewer and contributor 403); a viewer cannot ask for access; bad input 400; the company
 * and the inviter always come from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockInvite = jest.fn();
const mockAccess = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientHome', () => ({ clientHome: jest.fn() }));
jest.mock('../../services/clientPortal/clientMilestones', () => ({ clientProject: jest.fn() }));
jest.mock('../../services/clientPortal/clientFilesView', () => ({ clientFilesScreen: jest.fn(), clientUpload: jest.fn(), clientDownload: jest.fn() }));
jest.mock('../../services/clientPortal/clientMeetingsView', () => ({ clientMeetingsScreen: jest.fn() }));
jest.mock('../../services/clientPortal/clientPortalMeetings', () => ({ meetingSlots: jest.fn(), bookClientMeeting: jest.fn(), rescheduleClientMeeting: jest.fn() }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSchedule', () => ({ ScheduleRefused: class extends Error {}, CalendarUnavailable: class extends Error {} }));
jest.mock('../../services/clientPortal/clientTeam', () => ({ clientTeamScreen: (...a: unknown[]) => mockScreen(...a) }));
// EP3.2: the Team invite goes through the seat decision (clientTrainingWrites.inviteThroughSeats).
jest.mock('../../services/clientPortal/clientTrainingWrites', () => ({ inviteThroughSeats: (...a: unknown[]) => mockInvite(...a) }));
jest.mock('../../services/clientPortal/clientTeamWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientTeamWrites');
  return { ...real, inviteColleague: (...a: unknown[]) => mockInvite(...a), createAccessRequest: (...a: unknown[]) => mockAccess(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalRoutes';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const T = '/api/portal/client/team';
const INV = '/api/portal/client/team/invite';
const AR = '/api/portal/client/access-requests';

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ ours: [], theirs: [], accessRequests: [] });
  mockInvite.mockResolvedValue({ status: 'sent', created: true });
  mockAccess.mockResolvedValue({ created: true, id: 'ar1' });
});

describe('EP1.7 client team routes', () => {
  const all = () => [() => request(app).get(T), () => request(app).post(INV).send({ email: 'a@b.test', role: 'viewer' }), () => request(app).post(AR).send({ system: 'Procore' })];

  it('401 / 403 outside a company / 404 while off on all three; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    for (const m of [mockScreen, mockInvite, mockAccess]) expect(m).not.toHaveBeenCalled();
  });

  it('only a portal admin invites; a contributor asks for access; a viewer does neither', async () => {
    open('viewer');
    expect((await request(app).get(T).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(INV).set('Authorization', as('v')).send({ email: 'a@b.test', role: 'viewer' })).status).toBe(403);
    expect((await request(app).post(AR).set('Authorization', as('v')).send({ system: 'Procore' })).status).toBe(403);
    jest.clearAllMocks(); open('contributor');
    expect((await request(app).post(INV).set('Authorization', as('c')).send({ email: 'a@b.test', role: 'viewer' })).status).toBe(403);
    expect((await request(app).post(AR).set('Authorization', as('c')).send({ system: 'Procore' })).status).toBe(200);
    expect(mockInvite).not.toHaveBeenCalled();
  });

  it('the owner invites with the session company and inviter; bad input 400', async () => {
    open('owner');
    await request(app).post(`${INV}?org_id=org-evil`).set('Authorization', as('o1')).send({ email: 'New@C.test', role: 'contributor' });
    expect(mockInvite).toHaveBeenCalledWith('org-1', 'o1', { email: 'new@c.test', role: 'contributor', clientKey: expect.stringMatching(/^team:[0-9a-f]{40}$/) });
    // Seats full: the response says it is waiting (no email); the same email always gets the same key.
    mockInvite.mockResolvedValueOnce({ status: 'pending', created: true, reason: 'no_seat' });
    const waiting = await request(app).post(INV).set('Authorization', as('o1')).send({ email: 'new@c.test', role: 'contributor' });
    expect(waiting.body).toEqual({ email: 'new@c.test', role: 'contributor', status: 'pending', created: true, reason: 'no_seat' });
    expect(mockInvite.mock.calls[1][2].clientKey).toBe(mockInvite.mock.calls[0][2].clientKey);
    for (const body of [{ email: 'nope', role: 'viewer' }, { email: 'a@b.test', role: 'admin' }, { email: 'a@b.test', role: 'viewer', orgId: 'evil' }]) {
      expect((await request(app).post(INV).set('Authorization', as('o1')).send(body)).status).toBe(400);
    }
    expect((await request(app).post(AR).set('Authorization', as('o1')).send({})).status).toBe(400);
  });
});
