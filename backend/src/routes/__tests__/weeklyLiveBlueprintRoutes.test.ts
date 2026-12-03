jest.mock('../../services/weeklyLive/deck/deckService', () => ({
  ...jest.requireActual('../../services/weeklyLive/deck/deckService'), blueprintForEdit: jest.fn(), editDeck: jest.fn(), unlockEdits: jest.fn(),
}));

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { env } from '../../config/env';
import { MGMT_ROLES } from '../../services/access/mgmtRoles';
import { blueprintForEdit, DeckError, editDeck, unlockEdits } from '../../services/weeklyLive/deck/deckService';
import router from '../weeklyLivePlanRoutes';

/** WL9.6 blueprint routes: full administrators only, strict bodies and paths, the rules a broken edit hit, checked answers. */
const PID = '5b8a95b7-1a88-42d5-b257-fd786d071f6e';
const app = express(); app.use(express.json({ limit: '1mb' })); app.use(router);
const bearer = (claims: Record<string, unknown> = {}) => `Bearer ${jwt.sign({ sub: 'u', email: 'a@example.com', role: 'admin', ...claims }, env.jwtSecret)}`;
const URL = `/api/admin/live/plans/${PID}/deck/blueprint`;
type M = 'get' | 'patch' | 'post';
const go = (m: M, p: string, body: object = {}, auth: string | null = bearer()) => { let r = request(app)[m](p); if (auth) r = r.set('Authorization', auth); return m === 'get' ? r : r.send(body); };
const view = (over: object = {}) => ({ blueprint: { promise: 'x', slides: [] }, locked: ['slides.3.headline'], notPlaced: [], ...over });
const EDIT = { edits: [{ path: 'slides.3.headline', value: 'The note nobody reads.' }] };
const routes: [M, string, object][] = [['get', URL, {}], ['patch', URL, EDIT], ['post', `${URL}/unlock`, { paths: ['slides.3.headline'] }]];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const f of [blueprintForEdit, editDeck, unlockEdits]) (f as jest.Mock).mockResolvedValue(view());
});

it.each(routes)('%s %s: 401 without a login, 403 for every scoped role and sales', async (m, p, body) => {
  expect((await go(m, p, body, null)).status).toBe(401);
  for (const mgmt_role of MGMT_ROLES.filter((r) => r !== 'owner' && r !== 'admin')) expect([mgmt_role, (await go(m, p, body, bearer({ mgmt_role }))).status]).toEqual([mgmt_role, 403]);
  expect((await go(m, p, body, bearer({ role: 'sales' }))).status).toBe(403);
  expect(editDeck).not.toHaveBeenCalled(); expect(unlockEdits).not.toHaveBeenCalled(); expect(blueprintForEdit).not.toHaveBeenCalled();
});

it('reads the plan, saves edits and unlocks for a full administrator', async () => {
  expect((await go('get', URL)).body).toEqual(view());
  expect((await go('patch', URL, EDIT)).status).toBe(200);
  expect(editDeck).toHaveBeenCalledWith(PID, EDIT.edits);
  const g = { path: 'graphic', value: { svg: '<svg></svg>', alt: 'Sticky notes' } };
  expect((await go('patch', URL, { edits: [g] })).status).toBe(200);
  expect(editDeck).toHaveBeenLastCalledWith(PID, [g]);
  expect((await go('post', `${URL}/unlock`, { paths: ['graphic'] })).status).toBe(200);
  expect(unlockEdits).toHaveBeenCalledWith(PID, ['graphic']);
});

it.each([
  ['no edits', { edits: [] }],
  ['an extra key', { ...EDIT, extra: 1 }],
  ['a path with a prototype hop', { edits: [{ path: '__proto__.x', value: 'x' }] }],
  ['a path too deep', { edits: [{ path: 'slides.1.a.b.c.d', value: 'x' }] }],
  ['text over 2000 characters', { edits: [{ path: 'promise', value: 'x'.repeat(2001) }] }],
  ['a number out of range', { edits: [{ path: 'slides.3.min', value: 99 }] }],
  ['a graphic with extra keys', { edits: [{ path: 'graphic', value: { svg: '<svg/>', alt: 'a', onload: 'x' } }] }],
  ['21 edits', { edits: Array.from({ length: 21 }, () => EDIT.edits[0]) }],
])('400 on %s, before the service runs', async (_n, body) => {
  expect((await go('patch', URL, body)).status).toBe(400);
  expect(editDeck).not.toHaveBeenCalled();
});

it('404 on a bad id; 400 on a bad unlock body', async () => {
  expect((await go('get', '/api/admin/live/plans/nope/deck/blueprint')).status).toBe(404);
  expect((await go('post', `${URL}/unlock`, { paths: [] })).status).toBe(400);
  expect(unlockEdits).not.toHaveBeenCalled();
});

it('a broken edit comes back 400 with every rule it broke; a busy plan is 409', async () => {
  (editDeck as jest.Mock).mockRejectedValue(new DeckError(400, 'That edit breaks a rule for the deck.', 'bad_edit', ['run time is 72 minutes']));
  const r = await go('patch', URL, EDIT);
  expect([r.status, r.body.code, r.body.problems]).toEqual([400, 'bad_edit', ['run time is 72 minutes']]);
  (editDeck as jest.Mock).mockRejectedValue(new DeckError(409, 'A new plan is being written.', 'busy'));
  expect((await go('patch', URL, EDIT)).body.code).toBe('busy');
});

it('a malformed answer fails outside production; an unknown error is a plain 500', async () => {
  (blueprintForEdit as jest.Mock).mockResolvedValue({ blueprint: {}, locked: 'all' });
  expect((await go('get', URL)).status).toBe(500);
  (blueprintForEdit as jest.Mock).mockRejectedValue(new Error('db down'));
  const r = await go('get', URL);
  expect([r.status, r.body]).toEqual([500, { error: 'Something went wrong' }]);
});
