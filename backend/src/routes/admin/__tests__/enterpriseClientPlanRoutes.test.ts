/** A client's build plan over HTTP: who may do what, and how a refusal reads. The work itself is faked. */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockActs = { clientPlanReview: jest.fn(), updateClientPlanNotes: jest.fn(), startClientPlan: jest.fn(), approveClientPlan: jest.fn(), rebuildClientPages: jest.fn() };
jest.mock('../../../services/enterpriseIntake/clientPlan/clientPlanActions', () => {
  class ClientPlanRefused extends Error {
    constructor(readonly status: number, readonly code: string, message: string, readonly flags?: unknown) { super(message); }
  }
  return { ClientPlanRefused, ...Object.fromEntries(Object.keys(mockActs).map((k) => [k, (...a: any[]) => (mockActs as any)[k](...a)])) };
});

/* eslint-disable import/first */
import routes from '../enterpriseClientPlanRoutes';
import { env } from '../../../config/env';
import { ClientPlanRefused } from '../../../services/enterpriseIntake/clientPlan/clientPlanActions';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const SHA = 'a'.repeat(64);
const token = (email: string, role = 'admin') => `Bearer ${jwt.sign({ id: 'x', email, role }, env.jwtSecret, { expiresIn: '5m' })}`;
const ALI = token('ali@colaberry.com');
const STAFF = token('staff@example.test');
const app = express().use(express.json()).use(routes)
  .use((_e: any, _q: any, res: any, _n: any) => res.status(500).json({ error: 'internal' }));

const ROUTES = [
  { m: 'get', path: '', act: 'clientPlanReview', ok: 200, aliOnly: false, body: undefined },
  { m: 'put', path: '/notes', act: 'updateClientPlanNotes', ok: 200, aliOnly: false, body: { kickoff: 'k', decisions: [{ question: 'q', answer: 'a' }] } },
  { m: 'post', path: '/generate', act: 'startClientPlan', ok: 202, aliOnly: false, body: {} },
  { m: 'post', path: '/approve', act: 'approveClientPlan', ok: 200, aliOnly: true, body: { expectedSha: SHA, acknowledgeFlags: ['thin'] } },
  { m: 'post', path: '/rebuild-pages', act: 'rebuildClientPages', ok: 202, aliOnly: true, body: {} },
] as const;
const call = (r: (typeof ROUTES)[number], auth?: string, id = ID, body: any = r.body) => {
  const req = (request(app) as any)[r.m](`/api/admin/enterprise-clients/${id}/plan${r.path}`);
  if (auth) req.set('Authorization', auth);
  return body === undefined ? req : req.send(body);
};

beforeEach(() => Object.values(mockActs).forEach((f) => f.mockReset().mockResolvedValue({ done: true })));

describe.each(ROUTES.map((r) => [`${r.m} ${r.path || '/'}`, r] as const))('%s', (_n, r) => {
  const act = () => mockActs[r.act];
  it('401 without a login, and a participant login is not one', async () => {
    expect((await call(r)).status).toBe(401);
    expect((await call(r, token('s@example.test', 'participant'))).status).toBeGreaterThanOrEqual(401);
    expect(act()).not.toHaveBeenCalled();
  });
  it(r.aliOnly ? '403 for other staff, works for Ali and the owner role' : 'works for any admin', async () => {
    expect((await call(r, STAFF)).status).toBe(r.aliOnly ? 403 : r.ok);
    expect(act()).toHaveBeenCalledTimes(r.aliOnly ? 0 : 1);
    expect((await call(r, ALI)).status).toBe(r.ok);
    expect((await call(r, token('owner@example.test', 'super_admin'))).status).toBe(r.ok);
  });
  it('404 for an id that is not one, or an unknown client', async () => {
    expect((await call(r, ALI, 'nope')).status).toBe(404);
    expect(act()).not.toHaveBeenCalled();
    act().mockRejectedValue(new ClientPlanRefused(404, 'not_found', 'No such client'));
    expect((await call(r, ALI)).status).toBe(404);
  });
  it('409 with the reason and any flags; anything unexpected stays a plain 500', async () => {
    act().mockRejectedValue(new ClientPlanRefused(409, 'flags', 'Check these', [{ code: 'thin' }] as any));
    const res = await call(r, ALI);
    expect([res.status, res.body]).toEqual([409, { error: 'Check these', code: 'flags', flags: [{ code: 'thin' }] }]);
    act().mockRejectedValue(new Error('password=hunter2'));
    expect((await call(r, ALI)).body).toEqual({ error: 'internal' });
  });
});

it.each([
  [1, { kickoff: 'x'.repeat(60_001) }], [1, { decisions: [{ question: '', answer: 'a' }] }], [1, { extra: 1 }],
  [3, {}], [3, { expectedSha: 'short' }], [3, { expectedSha: SHA, acknowledgeFlags: 'thin' }],
])('400 for a bad body (route %i)', async (n, body) => {
  const res = await call(ROUTES[n], ALI, ID, body);
  expect(res.status).toBe(400);
  expect(mockActs[ROUTES[n].act]).not.toHaveBeenCalled();
});

it('passes on who approved, and a publish that could not be checked reads 503', async () => {
  await call(ROUTES[3], ALI);
  expect(mockActs.approveClientPlan).toHaveBeenCalledWith(ID, { expectedSha: SHA, acknowledgeFlags: ['thin'], by: 'ali@colaberry.com' });
  mockActs.approveClientPlan.mockRejectedValue(Object.assign(new Error('Try again.'), { status: 503, error_class: 'ClientBuildUnknown' }));
  const res = await call(ROUTES[3], ALI);
  expect([res.status, res.body]).toEqual([503, { error: 'Try again.', code: 'ClientBuildUnknown' }]);
});
