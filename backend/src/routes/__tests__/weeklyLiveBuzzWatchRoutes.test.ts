jest.mock('../../services/weeklyLive/buzzWatch/buzzWatchStore', () => {
  const actual = jest.requireActual('../../services/weeklyLive/buzzWatch/buzzWatchStore');
  return { WatchLimitError: actual.WatchLimitError, addWatch: jest.fn(), listWatches: jest.fn(), removeWatch: jest.fn() };
});

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { addWatch, listWatches, removeWatch, WatchLimitError } from '../../services/weeklyLive/buzzWatch/buzzWatchStore';
import router from '../weeklyLivePlanRoutes';

/** WL9.2 buzz watch routes: full administrators only, validated bodies, idempotent add, the cap as 409. */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const call = (method: 'get' | 'post' | 'delete', p: string, body?: object, auth: string | null = bearer()) => {
  let r = request(app)[method](p); if (auth) r = r.set('Authorization', auth); return body ? r.send(body) : r;
};
const ID = '0b6f1c2e-1a2b-4c3d-8e9f-001122334455';
const FAR = '2099-12-31';
const BODY = { slot: 'B', topic: 'avengers doomsday', names: ['doomsday'], likeOursQueries: ['avengers doomsday parody'], postOn: FAR };
const WATCH = { id: ID, slot: 'B', topic: 'avengers doomsday', names: ['doomsday'], queries: ['avengers doomsday parody'], post_on: FAR, last_checked_on: null, last_pass: null, last_reason: null, last_result: null, alerted_on: null };

beforeEach(() => {
  jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'log').mockImplementation(() => undefined);
  (addWatch as jest.Mock).mockResolvedValue({ watch: WATCH, created: true });
  (listWatches as jest.Mock).mockResolvedValue([WATCH]);
  (removeWatch as jest.Mock).mockResolvedValue(true);
});

it.each([['get', '/api/admin/live/buzz-watches', undefined], ['post', '/api/admin/live/buzz-watches', BODY], ['delete', `/api/admin/live/buzz-watches/${ID}`, undefined]] as const)(
  '%s %s: 401 without a login, 403 for every scoped role and for sales', async (method, p, body) => {
    expect((await call(method, p, body, null)).status).toBe(401);
    for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await call(method, p, body, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
    expect((await call(method, p, body, bearer({ role: 'sales' }))).status).toBe(403);
    expect(addWatch).not.toHaveBeenCalled(); expect(listWatches).not.toHaveBeenCalled(); expect(removeWatch).not.toHaveBeenCalled();
  });

it('an admin adds a watch (201), and adding it again returns the same watch (200)', async () => {
  const a = await call('post', '/api/admin/live/buzz-watches', BODY);
  expect(a.status).toBe(201);
  expect(addWatch).toHaveBeenCalledWith({ slot: 'B', topic: 'avengers doomsday', names: ['doomsday'], queries: ['avengers doomsday parody'], post_on: FAR, created_by: 'a@example.com' }, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  (addWatch as jest.Mock).mockResolvedValue({ watch: WATCH, created: false });
  const b = await call('post', '/api/admin/live/buzz-watches', BODY);
  expect(b.status).toBe(200); expect(b.body.watch.id).toBe(ID);
});

it('lists the watches and says whether the nightly run is switched on', async () => {
  const r = await call('get', '/api/admin/live/buzz-watches');
  expect(r.status).toBe(200); expect(r.body).toEqual({ enabled: false, watches: [WATCH] });
});

it('the 11th watch is a 409 with a plain message', async () => {
  (addWatch as jest.Mock).mockRejectedValue(new WatchLimitError());
  const r = await call('post', '/api/admin/live/buzz-watches', BODY);
  expect(r.status).toBe(409); expect(r.body.error).toMatch(/At most 10/);
});

it.each([
  ['a bad slot', { ...BODY, slot: 'E' }], ['no joke search', { ...BODY, likeOursQueries: [] }], ['four joke searches', { ...BODY, likeOursQueries: ['aa', 'bb', 'cc', 'dd'] }],
  ['an unknown field', { ...BODY, extra: 1 }], ['a date in the wrong shape', { ...BODY, postOn: '12/04/2026' }], ['a post date in the past', { ...BODY, postOn: '2020-01-01' }],
])('rejects %s with 400 before anything is stored', async (_n, body) => {
  expect((await call('post', '/api/admin/live/buzz-watches', body)).status).toBe(400);
  expect(addWatch).not.toHaveBeenCalled();
});

it('remove: 400 for a bad id, 404 when it is already gone', async () => {
  expect((await call('delete', '/api/admin/live/buzz-watches/not-a-uuid')).status).toBe(400);
  (removeWatch as jest.Mock).mockResolvedValue(false);
  expect((await call('delete', `/api/admin/live/buzz-watches/${ID}`)).status).toBe(404);
});

it('a watch that leaves in the wrong shape fails loud outside production', async () => {
  (listWatches as jest.Mock).mockResolvedValue([{ ...WATCH, post_on: new Date() }]);
  const r = await call('get', '/api/admin/live/buzz-watches');
  expect(r.status).toBe(500);
});

it('a database failure is a 500 with a plain message and no internals', async () => {
  (listWatches as jest.Mock).mockRejectedValue(Object.assign(new Error('password=SECRET'), { name: 'SequelizeConnectionError' }));
  const r = await call('get', '/api/admin/live/buzz-watches');
  expect(r.status).toBe(500); expect(JSON.stringify(r.body)).not.toContain('SECRET');
});
