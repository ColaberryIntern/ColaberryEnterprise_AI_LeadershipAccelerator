/**
 * EP1.6 client meeting routes through real Express (services mocked): 401 / 403 / 404-off before any service;
 * a viewer reads but cannot book or move; the start must be an ISO time (400); booking refusals keep their own
 * status and code; the calendar down is 503 with a plain message; the company always comes from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockSlots = jest.fn();
const mockBook = jest.fn();
const mockMove = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/clientPortal/clientHome', () => ({ clientHome: jest.fn() }));
jest.mock('../../services/clientPortal/clientMilestones', () => ({ clientProject: jest.fn() }));
jest.mock('../../services/clientPortal/clientFilesView', () => ({ clientFilesScreen: jest.fn(), clientUpload: jest.fn(), clientDownload: jest.fn() }));
jest.mock('../../services/clientPortal/clientMeetingsView', () => ({ clientMeetingsScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientPortalMeetings', () => ({
  meetingSlots: (...a: unknown[]) => mockSlots(...a), bookClientMeeting: (...a: unknown[]) => mockBook(...a), rescheduleClientMeeting: (...a: unknown[]) => mockMove(...a),
}));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSchedule', () => {
  class ScheduleRefused extends Error { constructor(public code: string, message: string, public http = 409) { super(message); } }
  class CalendarUnavailable extends Error {}
  return { ScheduleRefused, CalendarUnavailable };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalRoutes';
import { env } from '../../config/env';
import { ScheduleRefused, CalendarUnavailable } from '../../services/enterpriseIntake/enterpriseIntakeSchedule';
/* eslint-enable import/first */

const M = '/api/portal/client/meetings';
const MID = '22222222-3333-4444-8555-666666666666';
const START = '2026-12-03T16:00:00.000Z';
const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
app.use((err: Error, _q: express.Request, r: express.Response, _n: express.NextFunction) => { r.status(500).json({ error: err.message }); });

function open(role: 'owner' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: 'viewer' }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
});

describe('EP1.6 client meeting routes', () => {
  const calls = () => [
    () => request(app).get(M), () => request(app).get(`${M}/slots`),
    () => request(app).post(M).send({ start: START }), () => request(app).post(`${M}/${MID}/reschedule`).send({ start: START }),
  ];

  it('401 without a session, 403 outside a company, 404 while off; nothing reaches the services', async () => {
    for (const c of calls()) expect((await c()).status).toBe(401);
    for (const c of calls()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of calls()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    for (const m of [mockScreen, mockSlots, mockBook, mockMove]) expect(m).not.toHaveBeenCalled();
  });

  it('a viewer sees meetings and slots but cannot book or move', async () => {
    open('viewer');
    mockScreen.mockResolvedValue({ upcoming: [], past: [] });
    mockSlots.mockResolvedValue({ dates: [] });
    expect((await request(app).get(M).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).get(`${M}/slots`).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(M).set('Authorization', as('v')).send({ start: START })).status).toBe(403);
    expect((await request(app).post(`${M}/${MID}/reschedule`).set('Authorization', as('v')).send({ start: START })).status).toBe(403);
    expect(mockBook).not.toHaveBeenCalled();
  });

  it('book and move with the session company and person; never cached', async () => {
    open('owner');
    mockBook.mockResolvedValue({ id: 'm1' });
    mockMove.mockResolvedValue({ id: 'm2' });
    const b = await request(app).post(`${M}?org_id=org-evil`).set('Authorization', as('o1')).send({ start: START });
    expect([b.status, b.body]).toEqual([200, { meeting: { id: 'm1' } }]);
    expect(b.headers['cache-control']).toBe('no-store');
    expect(mockBook).toHaveBeenCalledWith('org-1', 'o1', START);
    await request(app).post(`${M}/${MID}/reschedule`).set('Authorization', as('o1')).send({ start: START });
    expect(mockMove).toHaveBeenCalledWith('org-1', 'o1', MID, START);
  });

  it('400 for a bad start or meeting id; refusals keep status and code; calendar down is 503', async () => {
    open('owner');
    for (const body of [{}, { start: 'tomorrow' }, { start: START, orgId: 'evil' }]) expect((await request(app).post(M).set('Authorization', as('o')).send(body)).status).toBe(400);
    expect((await request(app).post(`${M}/not-a-uuid/reschedule`).set('Authorization', as('o')).send({ start: START })).status).toBe(400);
    mockBook.mockRejectedValueOnce(new ScheduleRefused('slot_taken', 'That time was just taken. Pick another.'));
    const taken = await request(app).post(M).set('Authorization', as('o')).send({ start: START });
    expect([taken.status, taken.body.code]).toEqual([409, 'slot_taken']);
    mockMove.mockRejectedValueOnce(new ScheduleRefused('not_found', 'That meeting was not found.', 404));
    expect((await request(app).post(`${M}/${MID}/reschedule`).set('Authorization', as('o')).send({ start: START })).status).toBe(404);
    mockSlots.mockRejectedValueOnce(new CalendarUnavailable('timeout'));
    const down = await request(app).get(`${M}/slots`).set('Authorization', as('o'));
    expect([down.status, down.body.code]).toEqual([503, 'calendar_unavailable']);
    expect(down.body.error).not.toMatch(/timeout/);
  });
});
