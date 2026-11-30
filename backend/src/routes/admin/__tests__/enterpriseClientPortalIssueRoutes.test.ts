/**
 * EP2.5 staff Issue routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client 404 on
 * every route; a note posted twice with the same key reaches the service with that key (it inserts once); a keyless
 * note or a note without a visibility decision 400; a bad status 400; refusals keep their status.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listIssues: jest.fn(), setIssueStatus: jest.fn(), addIssueNote: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffIssues', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffIssues');
  return { ...real, listIssues: (...a: unknown[]) => mockSvc.listIssues(...a), setIssueStatus: (...a: unknown[]) => mockSvc.setIssueStatus(...a), addIssueNote: (...a: unknown[]) => mockSvc.addIssueNote(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalIssueRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { IssueRefused } from '../../../services/clientPortal/issueShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/issues`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'post' | 'patch';
const NOTE = { body: 'Fixed in today\'s build', clientVisible: true, clientKey: 'n-1' };
const ROUTES: Array<[Verb, string, unknown]> = [['get', '', {}], ['patch', `/${XID}`, { status: 'fixed' }], ['post', `/${XID}/notes`, NOTE]];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  mockSvc.listIssues.mockResolvedValue([]);
  mockSvc.setIssueStatus.mockResolvedValue({});
  mockSvc.addIssueNote.mockResolvedValue({ id: 'n1', created: true });
});

describe('EP2.5 staff Issue routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/issues${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('AUTH-SET double POST: the same key reaches the service both times; the company and staff id are passed on', async () => {
    for (let i = 0; i < 2; i += 1) expect((await call('post', `${BASE}/${XID}/notes`, REVENUE).send(NOTE)).status).toBe(200);
    expect(mockSvc.addIssueNote.mock.calls.map((c) => [c[0], c[1], c[2], c[3].clientKey])).toEqual([['org-1', XID, 'a1', 'n-1'], ['org-1', XID, 'a1', 'n-1']]);
    await call('patch', `${BASE}/${XID}`, REVENUE).send({ status: 'in_progress' });
    expect(mockSvc.setIssueStatus).toHaveBeenCalledWith('org-1', XID, 'in_progress');
  });

  it('keyless or undecided notes and bad statuses 400; refusals keep their status; anything else 500', async () => {
    expect((await call('post', `${BASE}/${XID}/notes`, REVENUE).send({ body: 'x', clientVisible: true })).status).toBe(400);
    expect((await call('post', `${BASE}/${XID}/notes`, REVENUE).send({ body: 'x', clientKey: 'k' })).status).toBe(400);
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ status: 'done' })).status).toBe(400);
    mockSvc.setIssueStatus.mockRejectedValueOnce(new IssueRefused('not found', 404));
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ status: 'fixed' })).status).toBe(404);
    mockSvc.listIssues.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
