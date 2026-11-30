jest.mock('../../services/weeklyLive/workspace/workspaceService', () => ({ ...jest.requireActual('../../services/weeklyLive/workspace/workspaceService'), getWorkspace: jest.fn(), setProofReady: jest.fn() }));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { getWorkspace, setProofReady, WorkspaceError } from '../../services/weeklyLive/workspace/workspaceService';
import router from '../weeklyLivePlanRoutes';

/** WL4.3 workspace routes: full administrators only, body validated, marker recorded, checked answer. */
const SID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e'; const CID = '6b8a95b7-1a88-42d5-b257-fd786d071f6e';
const app = express(); app.use(express.json()); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const go = (m: 'get' | 'post', p: string, body: object = {}, auth: string | null = bearer()) => { let r = request(app)[m](p); if (auth) r = r.set('Authorization', auth); return m === 'post' ? r.send(body) : r; };
const W = { session: { id: SID, title: 'T', cohortId: CID, cohortName: 'Cohort', sessionNumber: 5, date: '2026-11-30', start: '18:30', end: '19:30', status: 'scheduled', meetingLink: null },
  plan: null, deck: { saved: false, studio: false, slides: [] }, brief: null, checklist: [{ key: 'session', label: 'Session in the batch', state: 'done', detail: 'd' }] };
const ROUTES: ['get' | 'post', string, object][] = [['get', `/api/admin/live/sessions/${SID}/workspace`, {}], ['post', `/api/admin/live/sessions/${SID}/proof-ready`, { ready: true }]];

beforeEach(() => {
  jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (getWorkspace as jest.Mock).mockResolvedValue(W); (setProofReady as jest.Mock).mockResolvedValue(W);
});

it.each(ROUTES)('%s %s: 401 without a login, 403 for every scoped role', async (m, p, body) => {
  expect((await go(m, p, body, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await go(m, p, body, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect(setProofReady).not.toHaveBeenCalled();
});

it('reads the workspace and records who marked the proof', async () => {
  expect((await go('get', ROUTES[0][1])).body.session.id).toBe(SID);
  expect((await go('post', ROUTES[1][1], { ready: true })).status).toBe(200);
  expect(setProofReady).toHaveBeenCalledWith(SID, true, 'a@example.com');
});

it('refuses bad input, passes 404 through, and fails a malformed answer outside production', async () => {
  expect((await go('post', ROUTES[1][1], { ready: 'yes' })).status).toBe(400);
  expect((await go('post', ROUTES[1][1], {})).status).toBe(400);
  expect((await go('get', '/api/admin/live/sessions/nope/workspace')).status).toBe(404);
  (getWorkspace as jest.Mock).mockRejectedValueOnce(new WorkspaceError(404, 'Not found', 'not_found'));
  expect((await go('get', ROUTES[0][1])).status).toBe(404);
  (getWorkspace as jest.Mock).mockResolvedValue({ ...W, checklist: [{ key: 'vibes', label: 'x', state: 'done', detail: 'd' }] });
  expect((await go('get', ROUTES[0][1])).status).toBe(500);
});
