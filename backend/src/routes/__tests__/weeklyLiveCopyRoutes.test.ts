jest.mock('../../services/weeklyLive/postCopy', () => ({ ...jest.requireActual('../../services/weeklyLive/postCopy'), checkPostCopy: jest.fn(jest.requireActual('../../services/weeklyLive/postCopy').checkPostCopy) }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { checkPostCopy } from '../../services/weeklyLive/postCopy';
import router from '../weeklyLivePlanRoutes';

/** WL9.1 post copy check: full administrators only, validated body, checked response, nothing stored. */
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const post = (body: object, auth: string | null = bearer()) => { let r = request(app).post('/api/admin/live/copy-check'); if (auth) r = r.set('Authorization', auth); return r.send(body); };
const COPY = { platform: 'youtube', title: 'GTA 6 is too realistic', description: 'Join us Monday, $0 to attend.', tags: ['ai'] };
const real = jest.requireActual('../../services/weeklyLive/postCopy').checkPostCopy;

beforeEach(() => { jest.clearAllMocks(); (checkPostCopy as jest.Mock).mockImplementation(real); jest.spyOn(console, 'error').mockImplementation(() => undefined); jest.spyOn(console, 'log').mockImplementation(() => undefined); });

it('401 without a login, 403 for every scoped role and for sales', async () => {
  expect((await post(COPY, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await post(COPY, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect((await post(COPY, bearer({ role: 'sales' }))).status).toBe(403);
  expect(checkPostCopy).not.toHaveBeenCalled();
});

it('an admin gets every problem with its exact words', async () => {
  const r = await post(COPY);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ ok: false, platform: 'youtube', problems: [expect.objectContaining({ field: 'description', rule: 'zero_price', match: '$0' })] });
});

it('clean copy comes back ok, and the same request twice gives the same answer', async () => {
  const clean = { platform: 'linkedin', description: 'Build with AI, live, Mondays at 6:30 PM Central.' };
  const a = await post(clean); const b = await post(clean);
  expect(a.body).toEqual({ ok: true, platform: 'linkedin', problems: [] }); expect(b.body).toEqual(a.body);
});

it('an over-limit title is answered as too long, not refused', async () => {
  const r = await post({ platform: 'youtube', title: 'x'.repeat(150) });
  expect(r.status).toBe(200); expect(r.body.problems[0]).toMatchObject({ field: 'title', rule: 'too_long' });
});

it.each([
  ['an unknown platform', { platform: 'myspace', title: 'x' }], ['an unknown field', { ...COPY, extra: 1 }], ['no platform', { title: 'x' }],
  ['a title past the cap', { platform: 'youtube', title: 'x'.repeat(1001) }], ['tags that are not a list', { platform: 'youtube', tags: 'ai' }],
])('rejects %s with 400 before checking', async (_n, body) => {
  expect((await post(body)).status).toBe(400);
  expect(checkPostCopy).not.toHaveBeenCalled();
});

it('a response that drifts from its declared shape fails loudly outside production', async () => {
  (checkPostCopy as jest.Mock).mockReturnValue({ ok: true, platform: 'youtube', problems: [], extra: 1 });
  expect((await post(COPY)).status).toBe(500);
});
