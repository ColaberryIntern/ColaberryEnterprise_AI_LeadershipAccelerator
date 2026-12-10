jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));

import express from 'express';
import request from 'supertest';
import boardRouter, { setBoardReady } from '../boardRoutes';
import { liveInputsFromHealth, officeRoutes } from '../board/boardOfficeRoutes';
import type { LiveInputs } from '../../services/board/officeRooms';
import type { OfficeRoom, OfficeRoomStore } from '../../services/board/officeRooms';
import type { BoardIdentity } from '../../services/board/boardIdentity';

/** WC1.1: GET /api/board/office and the owner-only channel PUT. Rule details are in officeRooms.test.ts. */
const base: BoardIdentity = { email: 'x@colaberry.com', name: 'x', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
const STAFF = { ...base, email: 'farhat@colaberry.com', staff: true };
const OWNER = { ...base, email: 'ali@colaberry.com', isApprover: true, staff: true };
const INTERN = { ...base, email: 'omolola@gmail.com', agentDomains: ['sales'] };
const STUDENT = { ...base, email: 'stu@gmail.com', known: false, student: { enrollmentId: 'e1', cohortId: 'c1', activeProjectId: null } };

const room = (o: Partial<OfficeRoom>): OfficeRoom => ({ id: 1, key: 'k', name: 'n', topic: null, category: 'teams', kind: 'voice', sort: 0, audience: 'staff', hidden: false, channelId: null, ...o });
const ROOMS = [room({ id: 1, name: 'Rainmakers' }), room({ id: 2, name: 'Lounge', category: 'offices', audience: 'everyone' }),
  room({ id: 3, name: 'Ram private', category: 'channels', kind: 'text', hidden: true })];

const setChannel = jest.fn();
const fakeStore: OfficeRoomStore = { all: jest.fn(async () => ROOMS), setChannel: (...a) => setChannel(...a) };
const app = (who: BoardIdentity) => {
  const a = express(); a.use(express.json());
  a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
  a.use(officeRoutes({ store: fakeStore, serverId: async () => null }));
  return a;
};
const roomNames = (body: { categories: { rooms: { name: string }[] }[] }) => body.categories.flatMap((c) => c.rooms.map((r) => r.name));

let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); (fakeStore.all as jest.Mock).mockImplementation(async () => ROOMS); });
afterEach(() => errSpy.mockRestore());

describe('GET /api/board/office', () => {
  it('401 without a board sign-in (through the real board router)', async () => {
    const a = express(); a.use(express.json()); a.use(boardRouter);
    expect((await request(a).get('/api/board/office')).status).toBe(401);
  });
  it('staff get staff and everyone rooms; the hidden channel is never sent', async () => {
    const r = await request(app(STAFF)).get('/api/board/office');
    expect(r.status).toBe(200);
    expect(roomNames(r.body)).toEqual(['Rainmakers', 'Lounge']);
    expect(JSON.stringify(r.body)).not.toContain('Ram private');
    expect(r.body.live).toBe(false);
  });
  it('an intern gets only intern-audience rooms (not 403)', async () => {
    const r = await request(app(INTERN)).get('/api/board/office');
    expect(r.status).toBe(200);
    expect(roomNames(r.body)).toEqual(['Lounge']);
  });
  it('a student-only sign-in gets 403', async () => {
    const r = await request(app(STUDENT)).get('/api/board/office');
    expect(r.status).toBe(403); expect(r.body.error_class).toBe('NotInTheOffice');
  });
  it('a database that cannot be reached is a 503 with its class; anything else a 500; both logged', async () => {
    (fakeStore.all as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }));
    const r = await request(app(STAFF)).get('/api/board/office');
    expect(r.status).toBe(503); expect(r.body.error_class).toBe('SequelizeConnectionError');
    (fakeStore.all as jest.Mock).mockRejectedValueOnce(new TypeError('bug'));
    expect((await request(app(STAFF)).get('/api/board/office')).status).toBe(500);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe('PUT /api/board/office/rooms/:id/channel', () => {
  const C = '223456789012345678';
  it('owner sets a channel id; the same id twice is the same answer', async () => {
    setChannel.mockResolvedValue(true);
    for (let i = 0; i < 2; i++) expect((await request(app(OWNER)).put('/api/board/office/rooms/2/channel').send({ channelId: C })).body).toEqual({ ok: true });
    expect(setChannel).toHaveBeenCalledWith(2, C);
  });
  it('403 for anyone but the owner (staff and interns); nothing written', async () => {
    for (const who of [STAFF, INTERN]) expect((await request(app(who)).put('/api/board/office/rooms/2/channel').send({ channelId: C })).status).toBe(403);
    expect(setChannel).not.toHaveBeenCalled();
  });
  it('400 for a bad id or body; 404 for an unknown room', async () => {
    for (const [id, body] of [['x', { channelId: C }], ['2', { channelId: '12' }], ['2', { channelId: C, hidden: false }], ['2', { channelId: "1' OR 1=1" }]] as const) {
      expect((await request(app(OWNER)).put(`/api/board/office/rooms/${id}/channel`).send(body)).status).toBe(400);
    }
    expect(setChannel).not.toHaveBeenCalled();
    setChannel.mockResolvedValue(false);
    expect((await request(app(OWNER)).put('/api/board/office/rooms/99/channel').send({ channelId: C })).status).toBe(404);
  });
});

describe('GET /api/board/office: live or paused (WC3.5)', () => {
  const NOW = Date.UTC(2026, 11, 8, 18, 0, 0);
  const liveApp = (who: BoardIdentity, live: () => LiveInputs) => {
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
    a.use(officeRoutes({ store: fakeStore, serverId: async () => null, live, now: () => NOW }));
    return a;
  };
  it('dormant → live:false with "Live view paused"; fresh → live:true; 91 s stale → paused; recovers on the next poll', async () => {
    let inputs: LiveInputs = { configured: false, breakerOpen: false, lastEventAt: null };
    const a = liveApp(STAFF, () => inputs);
    let r = await request(a).get('/api/board/office');
    expect(r.status).toBe(200); expect(r.body.live).toBe(false); expect(r.body.note).toContain('Live view paused');
    inputs = { configured: true, breakerOpen: false, lastEventAt: NOW - 30_000 };
    r = await request(a).get('/api/board/office');
    expect(r.body).toMatchObject({ live: true, note: '' });
    inputs = { ...inputs, lastEventAt: NOW - 91_000 };
    expect((await request(a).get('/api/board/office')).body.live).toBe(false);
    inputs = { ...inputs, breakerOpen: true, lastEventAt: NOW };
    expect((await request(a).get('/api/board/office')).body.live).toBe(false);
    inputs = { ...inputs, breakerOpen: false };
    expect((await request(a).get('/api/board/office')).body.live).toBe(true);
    expect(roomNames((await request(a).get('/api/board/office')).body)).toEqual(['Rainmakers', 'Lounge']); // the hidden room stays out
  });
  it('WC3.4: live data reaches the page through the response schema; a hidden room\'s people are never sent', async () => {
    const G = '123456789012345678', CV = '223456789012345678', CH = '323456789012345678';
    (fakeStore.all as jest.Mock).mockImplementation(async () => [...ROOMS, room({ id: 4, name: 'Boston', category: 'conference', audience: 'everyone', channelId: CV }),
      room({ id: 5, name: 'Secret voice', category: 'offices', audience: 'everyone', hidden: true, channelId: CH })]);
    const presence = jest.fn(async () => new Map([
      [CV, { occupants: [{ name: 'Farhat Beig', mapped: true, peerKey: '11111111-1111-4111-8111-111111111111', muted: true }, { name: 'gamer_42', mapped: false, peerKey: null, muted: false }], since: '2026-12-08T17:50:00.000Z' }],
      [CH, { occupants: [{ name: 'Hidden Hal', mapped: false, peerKey: null, muted: false }], since: '2026-12-08T17:00:00.000Z' }]]));
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...INTERN, sessionId: 's1' }; next(); });
    a.use(officeRoutes({ store: fakeStore, serverId: async () => G, live: () => ({ configured: true, breakerOpen: false, lastEventAt: NOW }), now: () => NOW, presence }));
    const r = await request(a).get('/api/board/office');
    expect(r.status).toBe(200); expect(r.body.live).toBe(true);
    const boston = r.body.categories.flatMap((c: { rooms: unknown[] }) => c.rooms).find((x: { name: string }) => x.name === 'Boston');
    expect(boston).toMatchObject({ since: '2026-12-08T17:50:00.000Z', occupants: [{ name: 'Farhat Beig', mapped: true, muted: true }, { name: 'gamer_42', mapped: false, peerKey: null }] });
    expect(JSON.stringify(r.body)).not.toMatch(/Hidden Hal|Secret voice/);
    expect(errSpy).not.toHaveBeenCalled(); // the response schema accepted it
  });
  it('WC3.4: dormant → live:false, no occupants, and the presence source is never read', async () => {
    const presence = jest.fn(async () => new Map());
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...STAFF, sessionId: 's1' }; next(); });
    a.use(officeRoutes({ store: fakeStore, serverId: async () => '123456789012345678', live: () => ({ configured: false, breakerOpen: false, lastEventAt: null }), now: () => NOW, presence }));
    const r = await request(a).get('/api/board/office');
    expect(r.body.live).toBe(false); expect(JSON.stringify(r.body)).not.toContain('occupants'); expect(presence).not.toHaveBeenCalled();
  });
  it('WC3.4: a presence read that fails → 200 paused, one warn line with the error class and the correlation id', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...STAFF, sessionId: 's1' }; next(); });
    a.use(officeRoutes({ store: fakeStore, serverId: async () => '123456789012345678', live: () => ({ configured: true, breakerOpen: false, lastEventAt: NOW }), now: () => NOW,
      presence: async () => { throw Object.assign(new Error('down'), { name: 'SequelizeConnectionError' }); } }));
    const r = await request(a).get('/api/board/office');
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ live: false }); expect(r.body.note).toContain('Live view paused');
    const lines = logSpy.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((l) => l.event === 'board_office_occupants_failed');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'warn', error_class: 'SequelizeConnectionError', correlation_id: r.headers['x-correlation-id'] });
    logSpy.mockRestore();
  });
  it('liveInputsFromHealth: running states are configured; dormant, stopped and fatal states are not; any breaker but CLOSED is open', () => {
    const at = '2026-12-08T17:59:30.000Z';
    expect(liveInputsFromHealth({ state: 'live', breaker: 'CLOSED', lastEventAt: at })).toEqual({ configured: true, breakerOpen: false, lastEventAt: Date.parse(at) });
    for (const state of ['connecting', 'breaker_open'] as const) expect(liveInputsFromHealth({ state, breaker: 'CLOSED', lastEventAt: at }).configured).toBe(true);
    for (const state of ['dormant', 'stopped', 'failed_auth', 'failed_config'] as const) expect(liveInputsFromHealth({ state, breaker: 'CLOSED', lastEventAt: at }).configured).toBe(false);
    expect(liveInputsFromHealth({ state: 'live', breaker: 'HALF_OPEN', lastEventAt: at }).breakerOpen).toBe(true);
    expect(liveInputsFromHealth({ state: 'live', breaker: 'OPEN', lastEventAt: at }).breakerOpen).toBe(true);
    expect(liveInputsFromHealth({ state: 'live', breaker: 'CLOSED', lastEventAt: null }).lastEventAt).toBeNull();
    expect(liveInputsFromHealth({ state: 'live', breaker: 'CLOSED', lastEventAt: 'not a date' }).lastEventAt).toBeNull();
  });
  it('the default export reads this process\'s gateway: none running → paused', async () => {
    const { default: router } = await import('../board/boardOfficeRoutes');
    expect(typeof router).toBe('function');
    const { officeGatewayHealth } = await import('../../services/discord/officeGateway');
    expect(liveInputsFromHealth(officeGatewayHealth()).configured).toBe(false);
  });
});
