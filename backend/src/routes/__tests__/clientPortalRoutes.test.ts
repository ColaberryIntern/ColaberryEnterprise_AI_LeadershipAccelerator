/**
 * EP1.1 GET /api/portal/client/portal-status: what /ai-project asks before choosing which page to draw.
 * Never 404 (the old page must keep working while the switch is off); enabled only for a signed-in
 * member of a company whose switch is on; the company comes from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockHome = jest.fn();
const mockProject = jest.fn();
jest.mock('../../services/clientPortal/clientMilestones', () => ({ clientProject: (...a: unknown[]) => mockProject(...a) }));
jest.mock('../../services/clientPortal/clientHome', () => ({ clientHome: (...a: unknown[]) => mockHome(...a) }));
// EP1.6 meeting modules load the intake booking engine; mock them here (this suite tests other routes).
jest.mock('../../services/clientPortal/clientMeetingsView', () => ({ clientMeetingsScreen: jest.fn() }));
jest.mock('../../services/clientPortal/clientPortalMeetings', () => ({ meetingSlots: jest.fn(), bookClientMeeting: jest.fn(), rescheduleClientMeeting: jest.fn() }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSchedule', () => ({ ScheduleRefused: class extends Error {}, CalendarUnavailable: class extends Error {} }));
let mockEngagement: () => string | null = () => null;
jest.mock('../../services/enterpriseIntake/enterpriseEngagement', () => {
  const actual = jest.requireActual('../../services/enterpriseIntake/enterpriseEngagement');
  return { ...actual, engagementForOrg: jest.fn(async () => mockEngagement()), screensForOrg: jest.fn(async () => actual.SCREENS_BY_ENGAGEMENT[mockEngagement() || 'build']) };
});
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a), findByPk: async () => ({ name: 'Northline Glass' }) },
  AdminUser: { findAll: jest.fn() },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: () => Promise.resolve(null) },
  EnterpriseIntake: { findByPk: jest.fn() },
}));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalRoutes';
import { env } from '../../config/env';
/* eslint-enable import/first */

const URL = '/api/portal/client/portal-status';
const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(routes);

beforeEach(() => {
  jest.clearAllMocks();
  mockOrgFindOne.mockResolvedValue(null);
  mockMemberFindOne.mockResolvedValue(null);
  mockPortalFind.mockResolvedValue(null);
});

describe('EP1.1 portal-status', () => {
  it('401 without a session; 403 for an admin token', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    const adminTok = `Bearer ${jwt.sign({ id: 'a', role: 'admin' }, env.jwtSecret)}`;
    expect((await request(app).get(URL).set('Authorization', adminTok)).status).toBe(403);
  });

  it('enabled false for someone in no company, a company with no switch row, or the switch off', async () => {
    expect((await request(app).get(URL).set('Authorization', as('e1'))).body).toEqual({ enabled: false });
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    expect((await request(app).get(URL).set('Authorization', as('e1'))).body).toEqual({ enabled: false });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    const r = await request(app).get(URL).set('Authorization', as('e1'));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ enabled: false });
  });

  it('enabled true (with the role: owner admin, member viewer by default) once the switch is on; no role while off', async () => {
    mockPortalFind.mockResolvedValue(row({ enabled: true }));
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    expect((await request(app).get(URL).set('Authorization', as('owner'))).body).toEqual({ enabled: true, role: 'admin', company: 'Northline Glass', engagement: 'build', screens: ['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'] });
    mockOrgFindOne.mockResolvedValue(null);
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
    expect((await request(app).get(URL).set('Authorization', as('member'))).body).toEqual({ enabled: true, role: 'viewer', company: 'Northline Glass', engagement: 'build', screens: ['home', 'project', 'meetings', 'files', 'questions', 'proposal', 'issues', 'billing', 'team', 'training'] });
    expect(mockPortalFind).toHaveBeenLastCalledWith('org-1');
  });

  it('ignores any company named in the request', async () => {
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: true }));
    await request(app).get(`${URL}?org_id=org-evil`).set('Authorization', as('owner'));
    expect(mockPortalFind).toHaveBeenCalledWith('org-1');
    expect(mockPortalFind).not.toHaveBeenCalledWith('org-evil');
  });
});

describe('EP1.2 GET /api/portal/client/home', () => {
  const HOME = '/api/portal/client/home';
  beforeEach(() => mockHome.mockResolvedValue({ company: 'Northline Glass', stage: 'build', needed: [] }));

  it('401 without a session; 403 outside any company; 404 while the switch is off; never reaches Home', async () => {
    expect((await request(app).get(HOME)).status).toBe(401);
    expect((await request(app).get(HOME).set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    expect((await request(app).get(HOME).set('Authorization', as('owner'))).status).toBe(404);
    expect(mockHome).not.toHaveBeenCalled();
  });

  it('switch on: Home for the session company only, never cached', async () => {
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: true }));
    const r = await request(app).get(`${HOME}?org_id=org-evil`).set('Authorization', as('owner'));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.company).toBe('Northline Glass');
    expect(mockHome).toHaveBeenCalledWith('org-1');
  });

  it('an invited member (viewer) can read Home', async () => {
    mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
    mockPortalFind.mockResolvedValue(row({ enabled: true }));
    expect((await request(app).get(HOME).set('Authorization', as('member'))).status).toBe(200);
  });
});

describe('EP1.3 GET /api/portal/client/project', () => {
  const P = '/api/portal/client/project';
  beforeEach(() => mockProject.mockResolvedValue({ milestones: [], demo: { state: 'none' } }));

  it('401 / 403 / 404 while off, never reaching the service', async () => {
    expect((await request(app).get(P)).status).toBe(401);
    expect((await request(app).get(P).set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    expect((await request(app).get(P).set('Authorization', as('owner'))).status).toBe(404);
    expect(mockProject).not.toHaveBeenCalled();
  });

  it('switch on: the session company\'s project only, never cached', async () => {
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: true }));
    const r = await request(app).get(`${P}?org_id=org-evil`).set('Authorization', as('owner'));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(mockProject).toHaveBeenCalledWith('org-1');
  });
});
