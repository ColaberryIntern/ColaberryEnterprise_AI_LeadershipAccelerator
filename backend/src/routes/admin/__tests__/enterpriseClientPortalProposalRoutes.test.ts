/**
 * EP2.2 staff Proposal routes through the REAL section gate: 401, mentor 403, malformed client id 400, unknown client
 * 404 on every route; bad bodies and ids 400; refusals keep their status; the resolved company and the signed-in staff
 * member are passed on. Publishing needs only staff access (requireAli stays on the existing send / signed routes).
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listProposals: jest.fn(), createProposal: jest.fn(), setProposalVisibility: jest.fn(), replyToComment: jest.fn(), addInternalNote: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) } }));
jest.mock('../../../services/clientPortal/staffProposals', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffProposals');
  return { ...real, listProposals: (...a: unknown[]) => mockSvc.listProposals(...a), createProposal: (...a: unknown[]) => mockSvc.createProposal(...a),
    setProposalVisibility: (...a: unknown[]) => mockSvc.setProposalVisibility(...a), replyToComment: (...a: unknown[]) => mockSvc.replyToComment(...a),
    addInternalNote: (...a: unknown[]) => mockSvc.addInternalNote(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalProposalRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { ProposalRefused } from '../../../services/clientPortal/proposalShared';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const XID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/proposals`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
type Verb = 'get' | 'post' | 'patch';
const NEW = { title: 'Pilot', sections: ['Scope'] };
const ROUTES: Array<[Verb, string, unknown]> = [
  ['get', '', {}], ['post', '', NEW], ['patch', `/${XID}`, { clientVisible: true }], ['post', `/${XID}/replies`, { parentId: XID, body: 'Yes', clientKey: 'r-1' }], ['post', `/${XID}/notes`, { body: 'internal', clientKey: 'n-1' }],
];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  for (const f of Object.values(mockSvc)) f.mockResolvedValue({});
});

describe('EP2.2 staff Proposal routes', () => {
  it('every route: 401, mentor 403, malformed client id 400, unknown client 404; no service call', async () => {
    for (const [verb, p, body] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send(body as object)).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send(body as object)).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/x/portal/proposals${p}`, REVENUE).send(body as object)).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body as object)).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it('a revenue staff member (not Ali) creates and publishes; the company and the staff id are passed on', async () => {
    expect((await call('post', BASE, REVENUE).send(NEW)).status).toBe(200);
    expect(mockSvc.createProposal).toHaveBeenCalledWith('org-1', 'a1', { ...NEW, documents: [] });
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ clientVisible: true })).status).toBe(200);
    expect(mockSvc.setProposalVisibility).toHaveBeenCalledWith('org-1', XID, true);
    await call('post', `${BASE}/${XID}/notes`, REVENUE).send({ body: 'Floor is 90k', clientKey: 'n-1' });
    expect(mockSvc.addInternalNote).toHaveBeenCalledWith('org-1', XID, 'a1', { body: 'Floor is 90k', clientKey: 'n-1' });
  });

  it('AUTH-SET double POST: a reply or note sent twice reaches the service with the same key both times (the service inserts once)', async () => {
    const reply = { parentId: XID, body: 'Yes', clientKey: 'r-1' };
    for (let i = 0; i < 2; i += 1) expect((await call('post', `${BASE}/${XID}/replies`, REVENUE).send(reply)).status).toBe(200);
    expect(mockSvc.replyToComment.mock.calls.map((c) => c[3].clientKey)).toEqual(['r-1', 'r-1']);
    // No key, no write: a keyless reply or note could never be deduplicated.
    expect((await call('post', `${BASE}/${XID}/replies`, REVENUE).send({ parentId: XID, body: 'Yes' })).status).toBe(400);
    expect((await call('post', `${BASE}/${XID}/notes`, REVENUE).send({ body: 'x' })).status).toBe(400);
  });

  it('bad bodies and ids 400; refusals keep their status; anything else 500', async () => {
    expect((await call('post', BASE, REVENUE).send({ title: 'x', sections: [] })).status).toBe(400);
    expect((await call('post', BASE, REVENUE).send({ ...NEW, documents: [{ fileId: 'nope', label: 'x' }] })).status).toBe(400);
    expect((await call('patch', `${BASE}/not-a-uuid`, REVENUE).send({ clientVisible: true })).status).toBe(400);
    expect((await call('post', `${BASE}/${XID}/replies`, REVENUE).send({ parentId: XID, body: '', clientKey: 'r-2' })).status).toBe(400);
    mockSvc.setProposalVisibility.mockRejectedValueOnce(new ProposalRefused('accepted', 409));
    expect((await call('patch', `${BASE}/${XID}`, REVENUE).send({ clientVisible: false })).status).toBe(409);
    mockSvc.listProposals.mockRejectedValueOnce(new Error('db down'));
    expect((await call('get', BASE, REVENUE)).status).toBe(500);
  });
});
