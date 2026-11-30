/**
 * EP2.5 client Issue routes (services mocked, real access middleware): 401 / 403 outside a company / 404 while off;
 * everyone reads; a viewer cannot report (403); a contributor reports for the session company and person; a bad or
 * keyless body 400; refusals keep their status; no-store.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockReport = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientIssues', () => ({ clientIssuesScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientIssueWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientIssueWrites');
  return { ...real, reportIssue: (...a: unknown[]) => mockReport(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalIssueRoutes';
import { IssueRefused } from '../../services/clientPortal/issueShared';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const I = '/api/portal/client/issues';
const REPORT = { title: 'Round-trip jobs priced one way', clientKey: 'r-1' };

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ issues: [], canReport: true });
  mockReport.mockResolvedValue({ id: 'i1', number: 16, created: true });
});

describe('EP2.5 client Issue routes', () => {
  const all = () => [() => request(app).get(I), () => request(app).post(I).send(REPORT)];

  it('401 / 403 outside a company / 404 while the switch is off; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    expect(mockScreen).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('a viewer reads but cannot report; a contributor reports for the session company and person', async () => {
    open('viewer');
    expect((await request(app).get(I).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(I).set('Authorization', as('v')).send(REPORT)).status).toBe(403);
    expect(mockReport).not.toHaveBeenCalled();
    jest.clearAllMocks(); open('contributor');
    expect((await request(app).post(`${I}?org_id=other`).set('Authorization', as('c')).send(REPORT)).status).toBe(200);
    expect(mockReport).toHaveBeenCalledWith('org-1', 'c', { ...REPORT, severity: 'medium' });
  });

  it('keyless or bad body 400; refusals keep their status; anything else 500; no-store', async () => {
    open('owner');
    expect((await request(app).post(I).set('Authorization', as('o')).send({ title: 'x' })).status).toBe(400);
    expect((await request(app).post(I).set('Authorization', as('o')).send({ ...REPORT, status: 'fixed' })).status).toBe(400);
    mockReport.mockRejectedValueOnce(new IssueRefused('several at once', 409));
    expect((await request(app).post(I).set('Authorization', as('o')).send(REPORT)).status).toBe(409);
    mockScreen.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(I).set('Authorization', as('o'))).status).toBe(500);
    expect((await request(app).get(I).set('Authorization', as('o'))).headers['cache-control']).toBe('no-store');
  });
});
