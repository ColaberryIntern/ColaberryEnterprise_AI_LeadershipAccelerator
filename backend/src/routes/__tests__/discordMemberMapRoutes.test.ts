jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: jest.fn(), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));

import express from 'express';
import request from 'supertest';
import boardRouter, { setBoardReady } from '../boardRoutes';
import { officeMemberRoutes } from '../board/boardOfficeMemberRoutes';
import { memoryMemberMapStore, type MemberMapStore } from '../../services/discord/memberMap';
import type { BoardIdentity } from '../../services/board/boardIdentity';

/** WC3.2 (CC-20261205-sch1): PUT/DELETE /api/board/office/members/:discordUserId, owner only. */
const base: BoardIdentity = { email: 'x@colaberry.com', name: 'x', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
const OWNER = { ...base, email: 'ali@colaberry.com', isApprover: true, staff: true };
const STAFF = { ...base, email: 'farhat@colaberry.com', staff: true };
const KES = { ...base, email: 'kes@colaberry.com', isApprover: true, staff: true };
const INTERN = { ...base, email: 'omolola@gmail.com', agentDomains: ['sales'] };
const ID = '223456789012345678', T = new Date(Date.UTC(2026, 11, 8, 15));

let store: ReturnType<typeof memoryMemberMapStore>;
const app = (who: BoardIdentity, s: MemberMapStore = store) => {
  const a = express(); a.use(express.json());
  a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
  a.use(officeMemberRoutes({ store: s, now: () => T }));
  return a;
};
const path = (id = ID) => `/api/board/office/members/${id}`;

let errSpy: jest.SpyInstance;
beforeEach(() => { setBoardReady(true); store = memoryMemberMapStore(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('PUT /api/board/office/members/:discordUserId', () => {
  it('401 without a board sign-in (through the real board router), for PUT and DELETE', async () => {
    const a = express(); a.use(express.json()); a.use(boardRouter);
    expect((await request(a).put(path()).send({ email: 'farhat@colaberry.com' })).status).toBe(401);
    expect((await request(a).delete(path())).status).toBe(401);
  });
  it('the owner maps a member; the same mapping twice is one row and the same answer', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await request(app(OWNER)).put(path()).send({ email: ' Farhat@Colaberry.com ' });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true, discordUserId: ID, email: 'farhat@colaberry.com' });
    }
    expect([...store.rows()]).toEqual([[ID, { email: 'farhat@colaberry.com', setBy: 'ali@colaberry.com', setAt: T }]]);
  });
  it('a second PUT for the same member replaces the email (still one row)', async () => {
    await request(app(OWNER)).put(path()).send({ email: 'farhat@colaberry.com' });
    await request(app(OWNER)).put(path()).send({ email: 'ali@colaberry.com' });
    expect(await store.overrides()).toEqual(new Map([[ID, 'ali@colaberry.com']]));
  });
  it('403 for anyone but the owner (staff, another approver, an intern), for PUT and DELETE; nothing written', async () => {
    await store.set(ID, 'ali@colaberry.com', 'ali@colaberry.com', T);
    for (const who of [STAFF, KES, INTERN]) {
      const p = await request(app(who)).put(path()).send({ email: 'farhat@colaberry.com' });
      expect(p.status).toBe(403); expect(p.body.error_class).toBe('NotOwner');
      expect((await request(app(who)).delete(path())).status).toBe(403);
    }
    expect(await store.overrides()).toEqual(new Map([[ID, 'ali@colaberry.com']]));
  });
  it('400 on a bad id, a bad email, a missing email or an unknown field; nothing written', async () => {
    for (const id of ['123', '1'.repeat(21), 'abcdefghijklmnopqr', '22345678901234567x']) expect((await request(app(OWNER)).put(path(id)).send({ email: 'farhat@colaberry.com' })).status).toBe(400);
    for (const body of [{}, { email: 'not-an-email' }, { email: 'a@b.co', role: 'admin' }, { email: 'x'.repeat(250) + '@b.co' }]) {
      const r = await request(app(OWNER)).put(path()).send(body);
      expect(r.status).toBe(400); expect(r.body.error_class).toBe('ValidationError');
    }
    expect(store.rows().size).toBe(0);
  });
  it('17- and 20-digit ids are accepted (the boundaries)', async () => {
    for (const id of ['1'.repeat(17), '9'.repeat(20)]) expect((await request(app(OWNER)).put(path(id)).send({ email: 'farhat@colaberry.com' })).status).toBe(200);
    expect(store.rows().size).toBe(2);
  });
  it('an unreachable database is a 503 with its class; anything else a 500; both logged', async () => {
    const broken = (err: Error): MemberMapStore => ({ ...memoryMemberMapStore(), set: async () => { throw err; }, clear: async () => { throw err; } });
    const down = Object.assign(new Error('down'), { name: 'SequelizeConnectionError' });
    const r = await request(app(OWNER, broken(down))).put(path()).send({ email: 'farhat@colaberry.com' });
    expect(r.status).toBe(503); expect(r.body.error_class).toBe('SequelizeConnectionError');
    expect((await request(app(OWNER, broken(down))).delete(path())).status).toBe(503);
    expect((await request(app(OWNER, broken(new TypeError('bug')))).put(path()).send({ email: 'farhat@colaberry.com' })).status).toBe(500);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe('DELETE /api/board/office/members/:discordUserId', () => {
  it('removes the override; removing it again is still 200 (idempotent)', async () => {
    await store.set(ID, 'farhat@colaberry.com', 'ali@colaberry.com', T);
    expect((await request(app(OWNER)).delete(path())).body).toEqual({ ok: true, removed: true });
    expect((await request(app(OWNER)).delete(path())).body).toEqual({ ok: true, removed: false });
    expect(store.rows().size).toBe(0);
  });
  it('400 on a bad id', async () => {
    expect((await request(app(OWNER)).delete(path('12'))).status).toBe(400);
  });
});
