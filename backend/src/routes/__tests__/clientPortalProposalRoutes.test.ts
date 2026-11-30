/**
 * EP2.2 client Proposal routes (services mocked, real access middleware): 401 / 403 outside a company / 404 while off
 * on every route; everyone reads; a viewer cannot ask; only a portal admin accepts (contributor 403); malformed ids and
 * bodies 400; refusals keep their status; the company and person always come from the session.
 */
const mockOrgFindOne = jest.fn();
const mockMemberFindOne = jest.fn();
const mockPortalFind = jest.fn();
const mockClientMemberFind = jest.fn();
const mockScreen = jest.fn();
const mockComment = jest.fn();
const mockAccept = jest.fn();
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../models', () => ({
  Organization: { findOne: (...a: unknown[]) => mockOrgFindOne(...a) },
  OrgMember: { findOne: (...a: unknown[]) => mockMemberFindOne(...a) },
  ClientPortal: { findByPk: (...a: unknown[]) => mockPortalFind(...a) },
  ClientMember: { findOne: (...a: unknown[]) => mockClientMemberFind(...a) },
}));
jest.mock('../../services/clientPortal/clientProposal', () => ({ clientProposalScreen: (...a: unknown[]) => mockScreen(...a) }));
jest.mock('../../services/clientPortal/clientProposalWrites', () => {
  const real = jest.requireActual('../../services/clientPortal/clientProposalWrites');
  return { ...real, addClientComment: (...a: unknown[]) => mockComment(...a), acceptProposal: (...a: unknown[]) => mockAccept(...a) };
});

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../clientPortalProposalRoutes';
import { ProposalRefused } from '../../services/clientPortal/proposalShared';
import { env } from '../../config/env';
/* eslint-enable import/first */

const as = (sub: string) => `Bearer ${jwt.sign({ sub, role: 'participant' }, env.jwtSecret, { expiresIn: '5m' })}`;
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });
const app = express();
app.use(express.json());
app.use(routes);
const PID = '11111111-2222-4333-8444-555555555555';
const P = '/api/portal/client/proposal';
const COMMENT = `${P}/${PID}/comments`;
const ACCEPT = `${P}/${PID}/accept`;
const question = { section: 'Scope', body: 'Can payment 2 move?', clientKey: 'k1' };
const accept = { signerName: 'Jordan Lee', signerTitle: 'COO', version: 3 };

function open(role: 'owner' | 'contributor' | 'viewer') {
  mockPortalFind.mockResolvedValue(row({ enabled: true }));
  if (role === 'owner') { mockOrgFindOne.mockResolvedValue({ id: 'org-1' }); return; }
  mockMemberFindOne.mockResolvedValue({ org_id: 'org-1', role: 'member' });
  mockClientMemberFind.mockResolvedValue(row({ portal_role: role }));
}
beforeEach(() => {
  jest.clearAllMocks();
  for (const m of [mockOrgFindOne, mockMemberFindOne, mockClientMemberFind, mockPortalFind]) m.mockReset().mockResolvedValue(null);
  mockScreen.mockResolvedValue({ proposal: null, history: [], canComment: false, canAccept: false });
  mockComment.mockResolvedValue({ created: true });
  mockAccept.mockResolvedValue({ created: true, version: 3, acceptedAt: '2026-11-21T00:00:00.000Z' });
});

describe('EP2.2 client Proposal routes', () => {
  const all = () => [() => request(app).get(P), () => request(app).post(COMMENT).send(question), () => request(app).post(ACCEPT).send(accept)];

  it('401 / 403 outside a company / 404 while the switch is off; nothing reaches the services', async () => {
    for (const c of all()) expect((await c()).status).toBe(401);
    for (const c of all()) expect((await c().set('Authorization', as('nobody'))).status).toBe(403);
    mockOrgFindOne.mockResolvedValue({ id: 'org-1' });
    mockPortalFind.mockResolvedValue(row({ enabled: false }));
    for (const c of all()) expect((await c().set('Authorization', as('owner'))).status).toBe(404);
    for (const m of [mockScreen, mockComment, mockAccept]) expect(m).not.toHaveBeenCalled();
  });

  it('a viewer reads only; a contributor asks but cannot accept; the owner (admin) accepts', async () => {
    open('viewer');
    expect((await request(app).get(P).set('Authorization', as('v'))).status).toBe(200);
    expect((await request(app).post(COMMENT).set('Authorization', as('v')).send(question)).status).toBe(403);
    expect((await request(app).post(ACCEPT).set('Authorization', as('v')).send(accept)).status).toBe(403);
    jest.clearAllMocks(); open('contributor');
    expect((await request(app).post(COMMENT).set('Authorization', as('c')).send(question)).status).toBe(200);
    expect((await request(app).post(ACCEPT).set('Authorization', as('c')).send(accept)).status).toBe(403);
    expect(mockAccept).not.toHaveBeenCalled();
    jest.clearAllMocks(); open('owner');
    expect((await request(app).post(`${ACCEPT}?org_id=other`).set('Authorization', as('o')).send(accept)).status).toBe(200);
    expect(mockAccept).toHaveBeenCalledWith('org-1', 'o', PID, accept);
  });

  it('malformed id or body 400; refusals keep their status; anything else 500; no-store', async () => {
    open('owner');
    expect((await request(app).post(`${P}/nope/accept`).set('Authorization', as('o')).send(accept)).status).toBe(400);
    expect((await request(app).post(ACCEPT).set('Authorization', as('o')).send({ ...accept, version: 'three' })).status).toBe(400);
    expect((await request(app).post(COMMENT).set('Authorization', as('o')).send({ section: 'Scope', body: 'x' })).status).toBe(400);
    for (const status of [400, 404, 409] as const) {
      mockAccept.mockRejectedValueOnce(new ProposalRefused('no', status));
      expect((await request(app).post(ACCEPT).set('Authorization', as('o')).send(accept)).status).toBe(status);
    }
    mockScreen.mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).get(P).set('Authorization', as('o'))).status).toBe(500);
    expect((await request(app).get(P).set('Authorization', as('o'))).headers['cache-control']).toBe('no-store');
    expect(mockScreen).toHaveBeenLastCalledWith('org-1', 'admin');
  });
});
