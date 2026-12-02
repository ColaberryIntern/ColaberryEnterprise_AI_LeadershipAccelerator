jest.mock('../../services/weeklyLive/shorts/buzzCheck', () => ({ ...jest.requireActual('../../services/weeklyLive/shorts/buzzCheck'), runBuzzCheck: jest.fn(), runStoryProof: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { runBuzzCheck, runStoryProof } from '../../services/weeklyLive/shorts/buzzCheck';
import router from '../weeklyLivePlanRoutes';

/** The buzz check and C's story proof: full administrators only, validated bodies, checked responses. */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const post = (p: string, body: object, auth: string | null = bearer()) => { let r = request(app).post(p); if (auth) r = r.set('Authorization', auth); return r.send(body); };
const VIDEO = { id: 'a', url: 'https://www.youtube.com/watch?v=a', title: 'GTA 6 skit', channel: 'c', description: '', views: 7_000_000, publishedAt: '2026-11-21T00:00:00Z', ageDays: 11 };
const PART = { pass: true, days: 3, checked: 4, meeting: 3, proof: [VIDEO] };
const RESULT = { pass: true, topic: PART, likeOurs: { ...PART, days: 14 }, reason: 'Both parts pass.', humanCheck: 'h', topicName: 'gta 6', checkedAt: '2026-12-02T16:00:00.000Z', searches: 2 };
const BUZZ = { topic: 'gta 6', names: ['gta 6'], likeOursQueries: ['gta 6 skit'] };
const STORIES = { stories: [{ label: 'Nvidia', query: 'jensen huang nvidia', names: ['jensen huang'] }] };

beforeEach(() => {
  jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (runBuzzCheck as jest.Mock).mockResolvedValue(RESULT);
  (runStoryProof as jest.Mock).mockResolvedValue([{ label: 'Nvidia', pass: true, fresh: true, proof: VIDEO }]);
});

it.each([['/api/admin/live/buzz-check', BUZZ], ['/api/admin/live/story-proof', STORIES]])('%s: 401 without a login, 403 for every scoped role and for sales', async (p, body) => {
  expect((await post(p, body, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await post(p, body, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect((await post(p, body, bearer({ role: 'sales' }))).status).toBe(403);
  expect(runBuzzCheck).not.toHaveBeenCalled(); expect(runStoryProof).not.toHaveBeenCalled();
});

it('an admin runs a buzz check and gets the verdict with its proof', async () => {
  const r = await post('/api/admin/live/buzz-check', BUZZ);
  expect(r.status).toBe(200); expect(r.body.likeOurs.proof[0].url).toBe(VIDEO.url);
  expect(runBuzzCheck).toHaveBeenCalledWith(BUZZ);
});

it.each([
  ['no joke search', { topic: 'gta 6', likeOursQueries: [] }], ['too many joke searches', { ...BUZZ, likeOursQueries: ['aa', 'bb', 'cc', 'dd'] }],
  ['a one-letter topic', { ...BUZZ, topic: 'g' }], ['an unknown field', { ...BUZZ, extra: 1 }], ['a topic that is too long', { ...BUZZ, topic: 'x'.repeat(81) }],
])('rejects %s with 400 before YouTube is called', async (_name, body) => {
  expect((await post('/api/admin/live/buzz-check', body)).status).toBe(400);
  expect(runBuzzCheck).not.toHaveBeenCalled();
});

it('names default to an empty list', async () => {
  await post('/api/admin/live/buzz-check', { topic: 'gta 6', likeOursQueries: ['gta 6 skit'] });
  expect(runBuzzCheck).toHaveBeenCalledWith({ topic: 'gta 6', names: [], likeOursQueries: ['gta 6 skit'] });
});

it('YouTube down or over quota: 502 with a plain message, no internals', async () => {
  (runBuzzCheck as jest.Mock).mockRejectedValue(Object.assign(new Error('key=SECRET quota'), { name: 'RateLimitError' }));
  const r = await post('/api/admin/live/buzz-check', BUZZ);
  expect(r.status).toBe(502); expect(JSON.stringify(r.body)).not.toContain('SECRET');
});

it('story proof: validates and returns each story', async () => {
  const r = await post('/api/admin/live/story-proof', STORIES);
  expect(r.status).toBe(200); expect(r.body.stories[0]).toMatchObject({ label: 'Nvidia', pass: true });
  expect((await post('/api/admin/live/story-proof', { stories: [] })).status).toBe(400);
});

it('a response that drifts from its declared shape fails loudly outside production', async () => {
  (runBuzzCheck as jest.Mock).mockResolvedValue({ ...RESULT, extra: true });
  expect((await post('/api/admin/live/buzz-check', BUZZ)).status).toBe(502);
});
