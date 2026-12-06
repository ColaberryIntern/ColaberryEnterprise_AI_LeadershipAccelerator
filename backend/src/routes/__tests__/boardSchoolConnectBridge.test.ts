jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({
  verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: { revokeSession: jest.fn() },
}));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));
jest.mock('../../services/board/boardGovService', () => ({ govContractsFor: jest.fn() }));
// Storage only. The REAL communityRoomsController, REAL roomService.getRoomForViewer, REAL roomMessageService and the REAL
// roomEntitlementService run; the rows they read and write live in these in-memory tables.
const ROOMS = new Map<string, Record<string, unknown>>();
const MESSAGES: Array<Record<string, unknown>> = [];
jest.mock('../../services/communityService', () => ({ getOrCreateMember: jest.fn(async () => ({ display_name: 'Ada' })), derivePresence: jest.fn() }));
jest.mock('../../services/access/staffAccess', () => ({ isStaffEnrollment: jest.fn(async () => false) }));
// Presence (participantRoutes' inline handlers call these two services with req.participant.sub / .cohort_id).
const ONLINE = new Map<string, { cohort: string | null; at: number }>();
const mockTouch = jest.fn(async (sub: string) => { ONLINE.set(sub, { cohort: currentCohort, at: Date.now() }); return { ok: true }; });
const mockCohortPresence = jest.fn(async (_sub: string, cohort: string | null) =>
  [...ONLINE.entries()].filter(([, v]) => v.cohort === cohort).map(([enrollment_id]) => ({ enrollment_id, online: true })));
let currentCohort: string | null = 'c1';

import express, { Router } from 'express';
import request from 'supertest';
import { requireParticipant } from '../../middlewares/participantAuth';
import { attachCommunityStaffContext } from '../../middlewares/communityRoomsStaffContext';
import * as c from '../../controllers/communityRoomsController';
import CommunityRoom from '../../models/CommunityRoom';
import RoomMembership from '../../models/RoomMembership';
import RoomMessage from '../../models/RoomMessage';
import boardRouter, { setBoardReady } from '../boardRoutes';

// The rows the real services read and write (models' static methods spied; no database).
function useMemoryTables(): void {
  jest.spyOn(CommunityRoom, 'findByPk').mockImplementation((async (id: string) => ROOMS.get(id) ?? null) as never);
  jest.spyOn(RoomMembership, 'findOne').mockImplementation((async () => null) as never);
  jest.spyOn(RoomMessage, 'create').mockImplementation((async (row: Record<string, unknown>) => {
    const m = { id: `m${MESSAGES.length + 1}`, created_at: new Date(), deleted_at: null, moderation_state: 'visible', ...row };
    MESSAGES.push(m); return m;
  }) as never);
  jest.spyOn(RoomMessage, 'findAll').mockImplementation((async ({ where }: { where: Record<string, unknown> }) =>
    MESSAGES.filter((m) => m.room_id === where.room_id)) as never);
}

/**
 * SE1.4 (CC-20261205-sch1): Connect through the portal bridge, composed in server.ts's order. The community routes are
 * the real controller handlers behind the same chain communityRoomsRoutes uses (requireParticipant +
 * attachCommunityStaffContext; its flagGate is the env flag, unchanged by the bridge). Presence mirrors participantRoutes'
 * inline handlers line for line (that router imports ~100 modules).
 */
const portal = Router();
const P = '/api/portal/community';
const chain = [requireParticipant, attachCommunityStaffContext];
portal.get(`${P}/rooms/:id`, ...chain, c.getRoom);
portal.get(`${P}/rooms/:id/messages`, ...chain, c.listMessages);
portal.post(`${P}/rooms/:id/messages`, ...chain, c.postMessage);
portal.post(`${P}/presence/ping`, requireParticipant, async (req, res) => { res.json(await mockTouch(req.participant!.sub)); });
portal.get('/api/portal/cohort/presence', requireParticipant, async (req, res) => {
  res.json({ contacts: await mockCohortPresence(req.participant!.sub, req.participant!.cohort_id ?? null) });
});
const app = express();
app.use(express.json());
app.use(portal);
app.use(boardRouter);
app.use((_req, res) => { res.status(401).json({ error: 'stray requireAdmin' }); });

const student = (enrollmentId: string, cohortId: string) => ({ email: `${enrollmentId}@example.com`, name: enrollmentId, known: false, isApprover: false,
  sections: [], govMember: false, govProjects: [], agentDomains: [], student: { enrollmentId, cohortId, activeProjectId: null } });
const as = (who: ReturnType<typeof student>) => {
  mockVerifyBoard.mockResolvedValue({ email: who.email, sessionId: 's1' }); mockIdentity.mockResolvedValue(who); currentCohort = who.student.cohortId;
  return { Authorization: 'Bearer board.token.x' };
};
const B = '/api/board/school/portal';
const ADA = student('enr-ada', 'c1'), BEN = student('enr-ben', 'c2');
const supportRoom = (id: string, cohort: string) => ({ id, slug: `support-${cohort}`, name: 'Support', status: 'active', privacy: 'cohort', room_type: 'persistent',
  category: 'your_cohort', linked_cohort_id: cohort, is_system: true, metadata: { support: true } });

beforeEach(() => {
  jest.restoreAllMocks(); jest.clearAllMocks(); useMemoryTables(); setBoardReady(true); MESSAGES.length = 0; ONLINE.clear();
  ROOMS.clear(); ROOMS.set('room-c1', supportRoom('room-c1', 'c1')); ROOMS.set('room-c2', supportRoom('room-c2', 'c2'));
});

describe('Connect through the bridge runs the portal\'s own room rules', () => {
  it('a message posted from SYNAPSE is the portal\'s row, authored by the student, and the portal\'s read returns it', async () => {
    const post = await request(app).post(`${B}${P}/rooms/room-c1/messages`).set(as(ADA)).send({ content: 'Stuck on the Week 2 lab' });
    expect(post.status).toBe(201);
    expect(MESSAGES).toHaveLength(1);
    expect(MESSAGES[0]).toMatchObject({ room_id: 'room-c1', enrollment_id: 'enr-ada', sender_name: 'Ada', content: 'Stuck on the Week 2 lab' });
    const read = await request(app).get(`${B}${P}/rooms/room-c1/messages`).set(as(ADA));
    expect(read.status).toBe(200);
    expect(read.body.messages.map((m: { content: string }) => m.content)).toEqual(['Stuck on the Week 2 lab']);
  });

  it('another batch\'s room answers the portal\'s own refusal, unchanged: hidden (404) to view, 403 to post or read', async () => {
    const view = await request(app).get(`${B}${P}/rooms/room-c2`).set(as(ADA));
    expect(view.status).toBe(404); expect(view.body.error).toBe('Room not found');
    const post = await request(app).post(`${B}${P}/rooms/room-c2/messages`).set(as(ADA)).send({ content: 'hi' });
    expect(post.status).toBe(403); expect(post.body.error).toBe('You cannot post in this room');
    const read = await request(app).get(`${B}${P}/rooms/room-c2/messages`).set(as(ADA));
    expect(read.status).toBe(403);
    expect(MESSAGES).toHaveLength(0);
  });

  it('a batch-mate in the same cohort sees the room in full; the other cohort\'s student sees their own room', async () => {
    expect((await request(app).get(`${B}${P}/rooms/room-c1`).set(as(ADA))).body.visibility).toBe('full');
    expect((await request(app).get(`${B}${P}/rooms/room-c2`).set(as(BEN))).body.visibility).toBe('full');
  });

  it('the portal\'s validation reaches SYNAPSE word for word (an empty message is a 400)', async () => {
    const r = await request(app).post(`${B}${P}/rooms/room-c1/messages`).set(as(ADA)).send({ content: '' });
    expect(r.status).toBe(400); expect(MESSAGES).toHaveLength(0);
  });

  it('a presence ping from SYNAPSE shows the student online to their own batch, and not to another batch', async () => {
    await request(app).post(`${B}${P}/presence/ping`).set(as(ADA)).expect(200);
    expect(mockTouch).toHaveBeenCalledWith('enr-ada');
    const mine = await request(app).get(`${B}/api/portal/cohort/presence`).set(as(student('enr-cy', 'c1')));
    expect(mine.body.contacts).toEqual([{ enrollment_id: 'enr-ada', online: true }]);
    expect(mockCohortPresence).toHaveBeenLastCalledWith('enr-cy', 'c1');
    const other = await request(app).get(`${B}/api/portal/cohort/presence`).set(as(BEN));
    expect(other.body.contacts).toEqual([]);
  });
});
