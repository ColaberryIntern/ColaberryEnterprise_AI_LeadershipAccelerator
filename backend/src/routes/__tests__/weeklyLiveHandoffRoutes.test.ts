jest.mock('../../services/weeklyLive/handoff/handoffStore', () => ({ getHandoff: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { getHandoff } from '../../services/weeklyLive/handoff/handoffStore';
import router from '../weeklyLivePlanRoutes';

/** WL9.4 handoff status: full administrators only, status fields only, checked answer. */
const SID = '824f12eb-2a63-4b67-a872-f3d175b550e2';
const PATH = `/api/admin/live/sessions/${SID}/handoff`;
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const get = (p: string, auth: string | null = bearer()) => { const r = request(app).get(p); return auth ? r.set('Authorization', auth) : r; };
const ROW = { session_id: SID, recording_uuid: 'u-ep2', status: 'sent', video_mode: 'attached', attempts: 1, todo_id: '777', comment_id: '999', last_error: null, sent_at: new Date('2026-12-01T03:05:00Z'), updated_at: new Date('2026-12-01T03:05:00Z') };

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined); delete process.env.WEEKLY_LIVE_HANDOFF_ENABLED; });

it('401 without a login, 403 for every scoped role', async () => {
  expect((await get(PATH, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await get(PATH, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect(getHandoff).not.toHaveBeenCalled();
});

it('returns the status, a to-do link, and nothing else (no recording id, no comment id)', async () => {
  (getHandoff as jest.Mock).mockResolvedValue(ROW);
  process.env.WEEKLY_LIVE_HANDOFF_ENABLED = 'true';
  const r = await get(PATH);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ enabled: true, handoff: { status: 'sent', videoMode: 'attached', attempts: 1, todoUrl: 'https://3.basecamp.com/3945211/buckets/49210714/todos/777', lastError: null, sentAt: '2026-12-01T03:05:00.000Z', updatedAt: '2026-12-01T03:05:00.000Z' } });
  expect(JSON.stringify(r.body)).not.toContain('u-ep2');
});

it('no row yet: handoff null; flag off reads as off', async () => {
  (getHandoff as jest.Mock).mockResolvedValue(null);
  expect((await get(PATH)).body).toEqual({ enabled: false, handoff: null });
});

it('404 for a bad id, 500 on a store error or a malformed row outside production', async () => {
  expect((await get('/api/admin/live/sessions/nope/handoff')).status).toBe(404);
  (getHandoff as jest.Mock).mockRejectedValueOnce(new Error('db down'));
  expect((await get(PATH)).status).toBe(500);
  (getHandoff as jest.Mock).mockResolvedValueOnce({ ...ROW, status: 'mystery' });
  expect((await get(PATH)).status).toBe(500);
});
