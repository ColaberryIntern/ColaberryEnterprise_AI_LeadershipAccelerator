jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockVerifyBoard = jest.fn(), mockIdentity = jest.fn();
jest.mock('../../services/board/boardSessionService', () => ({ verifyBoardToken: (...a: unknown[]) => mockVerifyBoard(...a), startSignIn: jest.fn(), verifySignIn: jest.fn(), sqlBoardSessionStore: {} }));
jest.mock('../../services/board/boardCodeEmail', () => ({ sendBoardSignInCode: jest.fn() }));
jest.mock('../../services/board/boardIdentity', () => ({ resolveBoardIdentity: (...a: unknown[]) => mockIdentity(...a) }));

import express from 'express';
import request from 'supertest';
import boardRouter, { setBoardReady } from '../boardRoutes';
import { officeChannelRoutes } from '../board/boardOfficeChannelRoutes';
import { MessageRefused } from '../../services/board/boardOnline';
import { ensureChannelRoom, officeChannelSlug, postChannel, STALE_MS, type ChannelDeps, type ClaimRow, type ClaimStore } from '../../services/board/officeChannels';
import type { OfficeRoom } from '../../services/board/officeRooms';
import type { BoardIdentity } from '../../services/board/boardIdentity';

/**
 * WC2.2 (CC-20261205-sch1): office text channels as chat. Our audience check runs first (staff: every channel; an intern:
 * 'everyone' channels; hidden: 404; a student-only sign-in: 403), then the portal room service with an admin-shaped context.
 * "Post twice, store once": the same clientId posts once; a concurrent duplicate gets 409; a failed post frees the id.
 */
const base: BoardIdentity = { email: 'x@colaberry.com', name: 'x', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
const STAFF = { ...base, email: 'farhat@colaberry.com', staff: true };
const STAFF2 = { ...base, email: 'jackie@colaberry.com', staff: true };
const INTERN = { ...base, email: 'omolola@gmail.com', agentDomains: ['sales'] };
const STUDENT = { ...base, email: 'stu@gmail.com', known: false };
const ENR: Record<string, string> = { 'farhat@colaberry.com': 'e-farhat', 'jackie@colaberry.com': 'e-jackie', 'omolola@gmail.com': 'e-omolola' };

const room = (o: Partial<OfficeRoom>): OfficeRoom => ({ id: 1, key: 'k', name: 'n', topic: null, category: 'channels', kind: 'text', sort: 0, audience: 'everyone', hidden: false, channelId: null, ...o });
const ROOMS = [room({ id: 1, key: 'announcements', name: 'announcements' }), room({ id: 2, key: 'staff-chat', name: 'staff-chat', audience: 'staff' }),
  room({ id: 3, key: 'ram-private', name: 'Ram private', audience: 'staff', hidden: true }), room({ id: 4, key: 'lounge', name: 'Lounge', category: 'offices', kind: 'voice' })];
const C1 = '11111111-1111-4111-8111-111111111111', C2 = '22222222-2222-4222-8222-222222222222';

let clock = Date.parse('2026-12-08T15:00:00Z');
/** The same contract as sqlClaimStore: a token per claim; takeOver by the STORE's clock (here `clock`, there NOW()). */
type MemRow = ClaimRow & { token: string; at: number };
let tok = 0;
function memClaims(): ClaimStore & { rows: Map<string, MemRow> } {
  const rows = new Map<string, MemRow>();
  return { rows,
    async claim(clientId, roomKey, posterEmail) { if (rows.has(clientId)) return null; const token = 't' + (++tok); rows.set(clientId, { clientId, roomKey, posterEmail, messageId: null, token, at: clock }); return token; },
    async takeOver(clientId) { const r = rows.get(clientId); if (!r || r.messageId || !(clock - r.at > STALE_MS)) return null; r.token = 't' + (++tok); r.at = clock; return r.token; },
    async get(clientId) { return rows.get(clientId) ?? null; },
    async setMessage(clientId, token, messageId) { const r = rows.get(clientId); if (r && r.token === token) r.messageId = messageId; },
    async release(clientId, token) { const r = rows.get(clientId); if (r && r.token === token && !r.messageId) rows.delete(clientId); } };
}
function rig() {
  const rooms = new Map<string, { id: string; defaults: Record<string, unknown> }>(), stored: Array<{ id: string; room: string; by: string; text: string; ctx: unknown }> = [];
  let n = 0;
  const deps: ChannelDeps & { claims: ReturnType<typeof memClaims> } = {
    rooms: { all: jest.fn(async () => ROOMS), setChannel: jest.fn() },
    roomStore: { findOrCreate: jest.fn(async (slug: string, defaults: Record<string, unknown>) => { if (!rooms.has(slug)) rooms.set(slug, { id: 'room-' + slug, defaults }); const x = rooms.get(slug)!; return { id: x.id, privacy: x.defaults.privacy as string, linkedCohortId: (x.defaults.linked_cohort_id as string) ?? null }; }),
      findBySlug: jest.fn(async (slug: string) => (rooms.has(slug) ? { id: rooms.get(slug)!.id, privacy: rooms.get(slug)!.defaults.privacy as string, linkedCohortId: null } : null)),
      makeHidden: jest.fn(async (id: string) => { for (const x of rooms.values()) if (x.id === id) x.defaults = { ...x.defaults, privacy: 'cohort', linked_cohort_id: null }; }) },
    messages: {
      list: jest.fn(async (_ctx, roomId: string) => stored.filter((m) => m.room === roomId).map((m) => ({ id: m.id, enrollment_id: m.by, sender_name: m.by.slice(2), content: m.text, created_at: new Date('2026-12-08T15:00:00Z') }))),
      post: jest.fn(async (ctx: { enrollmentId: string }, roomId: string, text: string) => { const id = `m${++n}`; stored.push({ id, room: roomId, by: ctx.enrollmentId, text, ctx }); return { id }; }) },
    claims: memClaims(),
    enrollment: jest.fn(async (v: BoardIdentity) => { const id = ENR[v.email]; if (!id) throw new MessageRefused('Your email has no portal account to message from yet. Ask Ali to add you.', 409); return { id, cohortId: null }; }),
  };
  const app = (who: BoardIdentity) => {
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
    a.use(officeChannelRoutes(deps));
    return a;
  };
  return { deps, rooms, stored, app };
}
const URL = (k: string) => `/api/board/office/channels/${k}/messages`;

let errSpy: jest.SpyInstance, logSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); setBoardReady(true); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
afterEach(() => { errSpy.mockRestore(); logSpy.mockRestore(); });

describe('the channel room', () => {
  it('ensuring twice gives one private room with the office slug; a lost race reads the winner', async () => {
    const r = rig();
    const a = await ensureChannelRoom(ROOMS[0], r.deps.roomStore), b = await ensureChannelRoom(ROOMS[0], r.deps.roomStore);
    expect(a).toEqual(b); expect(r.rooms.size).toBe(1);
    const d = r.rooms.get(officeChannelSlug('announcements'))!.defaults;
    expect(d).toMatchObject({ slug: 'office-announcements', privacy: 'cohort', room_type: 'persistent', status: 'active' });
    expect(d.linked_cohort_id).toBeNull(); expect(r.deps.roomStore.makeHidden).not.toHaveBeenCalled();
    const race = { findOrCreate: jest.fn(async () => { throw Object.assign(new Error('dup'), { name: 'SequelizeUniqueConstraintError' }); }),
      findBySlug: jest.fn(async () => ({ id: 'winner', privacy: 'cohort', linkedCohortId: null })), makeHidden: jest.fn() };
    expect(await ensureChannelRoom(ROOMS[0], race)).toEqual({ id: 'winner' });
  });
  it('an existing office-* row that is private or linked to a cohort is corrected to hidden before use (dev/staging self-heal)', async () => {
    for (const bad of [{ privacy: 'private', linkedCohortId: null }, { privacy: 'cohort', linkedCohortId: 'c1' }, { privacy: 'public', linkedCohortId: null }]) {
      const store = { findOrCreate: jest.fn(async () => ({ id: 'old', ...bad })), findBySlug: jest.fn(), makeHidden: jest.fn(async () => undefined) };
      expect(await ensureChannelRoom(ROOMS[0], store)).toEqual({ id: 'old' });
      expect(store.makeHidden).toHaveBeenCalledWith('old');
    }
    const ok = { findOrCreate: jest.fn(async () => ({ id: 'fine', privacy: 'cohort', linkedCohortId: null })), findBySlug: jest.fn(), makeHidden: jest.fn() };
    await ensureChannelRoom(ROOMS[0], ok); expect(ok.makeHidden).not.toHaveBeenCalled();
  });
});

describe('GET/POST /api/board/office/channels/:key/messages', () => {
  it('401 without a board sign-in (through the real board router)', async () => {
    const a = express(); a.use(express.json()); a.use(boardRouter);
    expect((await request(a).get(URL('announcements'))).status).toBe(401);
  });
  it('an intern reads and posts in an everyone channel; the post is theirs, through an admin-shaped context after our check', async () => {
    const r = rig();
    const p = await request(r.app(INTERN)).post(URL('announcements')).send({ text: 'hello team', clientId: C1 });
    expect(p.status).toBe(200); expect(p.body).toEqual({ id: 'm1', duplicate: false });
    expect((r.deps.messages.post as jest.Mock).mock.calls[0][0]).toEqual({ enrollmentId: 'e-omolola', cohortId: null, isAdmin: true });
    const g = await request(r.app(INTERN)).get(URL('announcements'));
    expect(g.status).toBe(200);
    expect(g.body).toEqual({ key: 'announcements', name: 'announcements', messages: [{ id: 'm1', sender: 'omolola', text: 'hello team', at: '2026-12-08T15:00:00.000Z', mine: true }] });
    expect((await request(r.app(STAFF)).get(URL('announcements'))).body.messages[0].mine).toBe(false);
  });
  it('403: a student-only sign-in, and an intern on a staff-only channel (nothing posted); staff reach it', async () => {
    const r = rig();
    expect((await request(r.app(STUDENT)).get(URL('announcements'))).status).toBe(403);
    const i = await request(r.app(INTERN)).post(URL('staff-chat')).send({ text: 'x', clientId: C1 });
    expect(i.status).toBe(403); expect(i.body.error_class).toBe('NotYourChannel');
    expect((await request(r.app(INTERN)).get(URL('staff-chat'))).status).toBe(403);
    expect(r.deps.messages.post).not.toHaveBeenCalled(); expect(r.rooms.size).toBe(0);
    expect((await request(r.app(STAFF)).post(URL('staff-chat')).send({ text: 'x', clientId: C1 })).status).toBe(200);
  });
  it('404: unknown key, a hidden channel (even for staff), a voice room, an odd key', async () => {
    const r = rig();
    for (const k of ['nope', 'ram-private', 'lounge', 'Bad_Key']) expect((await request(r.app(STAFF)).get(URL(k))).status).toBe(404);
  });
  it('400: empty, oversize, a non-uuid clientId, an extra field; nothing posted', async () => {
    const r = rig();
    for (const body of [{ text: '   ', clientId: C1 }, { text: 'x'.repeat(4001), clientId: C1 }, { text: 'x', clientId: 'abc' }, { text: 'x', clientId: C1, as: 'ali' }]) {
      expect((await request(r.app(STAFF)).post(URL('announcements')).send(body)).status).toBe(400);
    }
    expect(r.deps.messages.post).not.toHaveBeenCalled();
  });
  it('the same clientId twice: postMessage is called once and both answers carry the same message id', async () => {
    const r = rig();
    const a = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'once', clientId: C1 });
    const b = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'once', clientId: C1 });
    expect(a.body).toEqual({ id: 'm1', duplicate: false }); expect(b.status).toBe(200); expect(b.body).toEqual({ id: 'm1', duplicate: true });
    expect(r.deps.messages.post).toHaveBeenCalledTimes(1); expect(r.stored).toHaveLength(1);
  });
  it('two posts at once with one clientId: one stored, the other 409 "already sending"', async () => {
    const r = rig();
    let release!: () => void;
    (r.deps.messages.post as jest.Mock).mockImplementationOnce(async (ctx: { enrollmentId: string }, roomId: string, text: string) => {
      await new Promise<void>((res) => { release = res; }); r.stored.push({ id: 'm9', room: roomId, by: ctx.enrollmentId, text, ctx }); return { id: 'm9' };
    });
    const first = request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C1 }).then((x) => x);
    for (let i = 0; !release && i < 1000; i++) await new Promise((res) => setImmediate(res)); // bounded: a regression fails, never hangs
    expect(release).toBeDefined();
    const second = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C1 });
    expect(second.status).toBe(409); expect(second.body.error_class).toBe('AlreadySending');
    release();
    expect((await first).body).toEqual({ id: 'm9', duplicate: false });
    expect(r.stored).toHaveLength(1);
  });
  it('a failed post frees the claim, so the retry with the same id stores exactly one', async () => {
    const r = rig();
    (r.deps.messages.post as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const a = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C1 });
    expect(a.status).toBe(503); expect(r.deps.claims.rows.has(C1)).toBe(false);
    const b = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C1 });
    expect(b.status).toBe(200); expect(r.stored).toHaveLength(1);
  });
  it('another person reusing my clientId gets 409 and nothing is posted for them', async () => {
    const r = rig();
    await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'mine', clientId: C1 });
    const b = await request(r.app(STAFF2)).post(URL('announcements')).send({ text: 'theirs', clientId: C1 });
    expect(b.status).toBe(409); expect(b.body.error_class).toBe('ClientIdTaken'); expect(r.stored).toHaveLength(1);
    // the same id in another channel is refused too
    expect((await request(r.app(STAFF)).post(URL('staff-chat')).send({ text: 'x', clientId: C1 })).status).toBe(409);
  });
  it('a database failure reading the channels is 503; no portal account is 409', async () => {
    const r = rig();
    (r.deps.rooms.all as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'SequelizeConnectionRefusedError' }));
    expect((await request(r.app(STAFF)).get(URL('announcements'))).status).toBe(503);
    const none = await request(r.app({ ...STAFF, email: 'new@colaberry.com' })).post(URL('announcements')).send({ text: 'x', clientId: C2 });
    expect(none.status).toBe(409); expect(none.body.error_class).toBe('MessageRefused'); expect(r.deps.claims.rows.size).toBe(0);
  });
  it('a pending claim older than 2 minutes (a send that never settled) is taken over by the next send, which stores once', async () => {
    const r = rig();
    await r.deps.claims.claim(C2, 'announcements', 'farhat@colaberry.com'); // the crashed first attempt
    clock += 119_000;
    expect((await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C2 })).status).toBe(409); // not stale yet
    clock += 2_000;
    const b = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C2 });
    expect(b.status).toBe(200); expect(b.body).toEqual({ id: 'm1', duplicate: false }); expect(r.stored).toHaveLength(1);
    expect(r.deps.claims.rows.get(C2)!.messageId).toBe('m1');
    const c = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C2 });
    expect(c.body).toEqual({ id: 'm1', duplicate: true }); expect(r.stored).toHaveLength(1);
    // someone else can never take over my stale claim
    await r.deps.claims.claim(C1, 'announcements', 'farhat@colaberry.com'); clock += 200_000;
    expect((await request(r.app(STAFF2)).post(URL('announcements')).send({ text: 'y', clientId: C1 })).status).toBe(409);
    expect(r.stored).toHaveLength(1);
  });
  it('two takers of one stale claim at once: one posts, the other is 409', async () => {
    const r = rig();
    await r.deps.claims.claim(C2, 'announcements', 'farhat@colaberry.com'); clock += 130_000;
    const [a, b] = await Promise.all([postChannel(STAFF, 'announcements', 'x', C2, r.deps).catch((e) => e), postChannel(STAFF, 'announcements', 'x', C2, r.deps).catch((e) => e)]);
    const ok = [a, b].filter((x) => !(x instanceof Error)), refused = [a, b].filter((x) => x instanceof Error);
    expect(ok).toHaveLength(1); expect(refused[0]).toMatchObject({ status: 409, errorClass: 'AlreadySending' }); expect(r.stored).toHaveLength(1);
  });
  it('a slow old sender whose claim was taken over cannot delete or overwrite the new taker\'s claim', async () => {
    const r = rig();
    const oldToken = (await r.deps.claims.claim(C2, 'announcements', 'farhat@colaberry.com'))!;
    clock += 130_000;
    const b = await request(r.app(STAFF)).post(URL('announcements')).send({ text: 'x', clientId: C2 });
    expect(b.body).toEqual({ id: 'm1', duplicate: false });
    await r.deps.claims.release(C2, oldToken);              // the old sender's post fails late
    await r.deps.claims.setMessage(C2, oldToken, 'm-old');  // or lands late
    expect(r.deps.claims.rows.get(C2)).toMatchObject({ messageId: 'm1' });
    // and an unfinished claim is only released by its own token
    const t2 = (await r.deps.claims.claim(C1, 'announcements', 'farhat@colaberry.com'))!;
    await r.deps.claims.release(C1, 'not-mine'); expect(r.deps.claims.rows.has(C1)).toBe(true);
    await r.deps.claims.release(C1, t2); expect(r.deps.claims.rows.has(C1)).toBe(false);
  });
  it('postChannel directly: a claim recorded with no message id yet is "already sending", never a second post', async () => {
    const r = rig();
    await r.deps.claims.claim(C2, 'announcements', 'farhat@colaberry.com');
    await expect(postChannel(STAFF, 'announcements', 'x', C2, r.deps)).rejects.toMatchObject({ status: 409, errorClass: 'AlreadySending' });
    expect(r.deps.messages.post).not.toHaveBeenCalled();
  });
});
