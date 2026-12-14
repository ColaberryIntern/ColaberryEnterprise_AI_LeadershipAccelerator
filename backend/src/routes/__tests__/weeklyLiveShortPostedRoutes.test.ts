jest.mock('../../services/weeklyLive/content/piecePosting', () => ({
  ...jest.requireActual('../../services/weeklyLive/content/piecePosting'),
  recordPosted: jest.fn(),
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { recordPosted } from '../../services/weeklyLive/content/piecePosting';
import router from '../weeklyLivePlanRoutes';

/** Recording which video a planned Short went out as (WL6.3): admins only, checked slot, checked id. */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const SID = '7a5a2e1c-1111-4c3e-9b11-9f0c0a0b0c0d';
const VID = 'dQw4w9WgXcQ';
const path = (slot: string) => `/api/admin/live/sessions/${SID}/content-plan/${slot}/posted`;
const post = (slot: string, body: unknown = { videoId: VID }, auth: string | null = bearer()) => {
  let r = request(app).post(path(slot));
  if (auth) r = r.set('Authorization', auth);
  return r.send(body as object);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  (recordPosted as jest.Mock).mockResolvedValue({ recorded: true, change: 'recorded', previousVideoId: null, previousStatus: 'planned' });
});

it('401 without a login, 403 for every scoped role and for sales', async () => {
  expect((await post('A', { videoId: VID }, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) {
    expect([mgmt_role, (await post('A', { videoId: VID }, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  }
  expect((await post('A', { videoId: VID }, bearer({ role: 'sales' }))).status).toBe(403);
  expect(recordPosted).not.toHaveBeenCalled();
});

it('an admin records the id and gets back what changed', async () => {
  const r = await post('A');
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ sessionId: SID, slot: 'A', videoId: VID, change: 'recorded', replaced: null, wasStatus: 'planned' });
  expect(recordPosted).toHaveBeenCalledWith({ sessionId: SID, pieceKey: 'A', videoId: VID, postedAt: undefined });
});

it('reports a correction as replaced, naming the id it replaced', async () => {
  (recordPosted as jest.Mock).mockResolvedValue({ recorded: true, change: 'replaced', previousVideoId: 'aaaaaaaaaaa', previousStatus: 'posted' });
  const r = await post('A');
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ change: 'replaced', replaced: 'aaaaaaaaaaa' });
});

it.each(['A', 'B', 'C', 'D'])('accepts slot %s', async (slot) => {
  expect((await post(slot)).status).toBe(200);
});

it.each([
  ['a slot outside the mix', 'E'],
  ['a lowercase slot', 'a'],
  ['the long video', 'long_video'],
])('rejects %s with 400 before anything is written', async (_name, slot) => {
  const r = await post(slot);
  expect(r.status).toBe(400);
  expect(r.body.error).toContain('A, B, C, D');
  expect(recordPosted).not.toHaveBeenCalled();
});

it.each([
  ['no body at all', {}],
  ['an empty id', { videoId: '' }],
  ['an unknown field', { videoId: VID, note: 'posted it' }],
])('rejects %s with 400', async (_name, body) => {
  expect((await post('A', body)).status).toBe(400);
  expect(recordPosted).not.toHaveBeenCalled();
});

it.each([
  ['a whole shorts url', 'https://www.youtube.com/shorts/dQw4w9WgXcQ'],
  ['a short id', 'dQw4w9WgXc'],
  ['an id with a space', 'dQw4w9Wg cQ'],
])('refuses %s and says where the id is in the link', async (_name, videoId) => {
  const r = await post('A', { videoId });
  expect(r.status).toBe(400);
  expect(r.body.error).toContain('11 characters');
  expect(recordPosted).not.toHaveBeenCalled();
});

it('passes a given posting time through, and refuses one it cannot read', async () => {
  await post('A', { videoId: VID, postedAt: '2026-12-15T18:00:00Z' });
  expect((recordPosted as jest.Mock).mock.calls[0][0].postedAt).toEqual(new Date('2026-12-15T18:00:00Z'));
  const bad = await post('A', { videoId: VID, postedAt: 'last tuesday' });
  expect(bad.status).toBe(400);
  expect(bad.body.error).toContain('date');
});

it('404 when no such Short was planned, rather than inventing a row', async () => {
  (recordPosted as jest.Mock).mockResolvedValue({ recorded: false, reason: 'no_such_piece', detail: 'no D piece is planned for this class' });
  const r = await post('D');
  expect(r.status).toBe(404);
  expect(r.body.error).toContain('no D piece is planned');
});

it('a database failure is a 500 with nothing internal in it', async () => {
  (recordPosted as jest.Mock).mockRejectedValue(Object.assign(new Error('relation "weekly_live_content_pieces" does not exist'), { name: 'SequelizeDatabaseError' }));
  const r = await post('A');
  expect(r.status).toBe(500);
  expect(JSON.stringify(r.body)).not.toContain('relation');
});

it('logs the change with its slot and id, so a correction is traceable', async () => {
  (recordPosted as jest.Mock).mockResolvedValue({ recorded: true, change: 'replaced', previousVideoId: 'aaaaaaaaaaa', previousStatus: 'posted' });
  await post('C');
  const line = (console.log as jest.Mock).mock.calls.map((c) => String(c[0])).find((l) => l.includes('short_posted'));
  expect(line).toBeDefined();
  expect(JSON.parse(String(line)).context).toMatchObject({ slot: 'C', videoId: VID, change: 'replaced', replaced: 'aaaaaaaaaaa' });
});
