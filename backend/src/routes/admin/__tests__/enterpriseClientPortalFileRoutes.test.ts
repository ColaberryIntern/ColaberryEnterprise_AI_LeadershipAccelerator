/**
 * EP1.5 staff file and request routes, through the REAL section gate and real tokens: every route 401
 * without a token and 403 for a mentor; malformed client id 400; unknown client 404; a client with no
 * business account 409 on upload; a share is internal unless clientVisible=true; ids pass through with
 * the resolved company only.
 */
const mockIntakeFind = jest.fn();
const mockSvc = { listRequests: jest.fn(), createRequest: jest.fn(), updateRequest: jest.fn(), deleteRequest: jest.fn(), listFiles: jest.fn(), setFileVisibility: jest.fn(), staffDownload: jest.fn(), staffShare: jest.fn() };
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../models', () => ({ EnterpriseIntake: { findByPk: (...a: unknown[]) => mockIntakeFind(...a) }, ClientPortal: { findByPk: jest.fn() } }));
jest.mock('../../../services/clientPortal/staffRequests', () => {
  const real = jest.requireActual('../../../services/clientPortal/staffRequests');
  return { ...real, listRequests: (...a: unknown[]) => mockSvc.listRequests(...a), createRequest: (...a: unknown[]) => mockSvc.createRequest(...a),
    updateRequest: (...a: unknown[]) => mockSvc.updateRequest(...a), deleteRequest: (...a: unknown[]) => mockSvc.deleteRequest(...a) };
});
jest.mock('../../../services/clientPortal/staffFiles', () => ({
  listFiles: (...a: unknown[]) => mockSvc.listFiles(...a), setFileVisibility: (...a: unknown[]) => mockSvc.setFileVisibility(...a),
  staffDownload: (...a: unknown[]) => mockSvc.staffDownload(...a), staffShare: async (...a: unknown[]) => mockSvc.staffShare(...a),
}));

/* eslint-disable import/first */
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import routes from '../enterpriseClientPortalFileRoutes';
import { mgmtSectionGate } from '../../../middlewares/mgmtSectionGate';
import { env } from '../../../config/env';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const RID = '22222222-3333-4444-8555-666666666666';
const BASE = `/api/admin/enterprise-clients/${ID}/portal`;
const token = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'a1', email: 's@example.test', role: 'admin', ...claims }, env.jwtSecret, { expiresIn: '5m' })}`;
const REVENUE = token({ mgmt_role: 'revenue' });
const MENTOR = token({ mgmt_role: 'mentor' });
const PDF = Buffer.from('%PDF-1.7\n');
const app = express();
app.use(express.json());
app.use(mgmtSectionGate);
app.use(routes);
app.use((err: Error, _q: express.Request, r: express.Response, _n: express.NextFunction) => { r.status(500).json({ error: err.message }); });

type Verb = 'get' | 'post' | 'patch' | 'delete';
const ROUTES: Array<[Verb, string]> = [
  ['get', '/requests'], ['post', '/requests'], ['patch', `/requests/${RID}`], ['delete', `/requests/${RID}`],
  ['get', '/files'], ['patch', `/files/${RID}`], ['post', '/files'], ['get', `/files/${RID}/download`],
];
const call = (verb: Verb, url: string, auth?: string) => { const r = request(app)[verb](url); return auth ? r.set('Authorization', auth) : r; };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k] });

beforeEach(() => {
  jest.clearAllMocks();
  mockIntakeFind.mockReset().mockResolvedValue(row({ org_id: 'org-1' }));
  mockSvc.staffShare.mockResolvedValue({ created: true, file: { id: 'f1' } });
});

describe('EP1.5 staff file and request routes', () => {
  it('every route: 401 without a token, 403 for a mentor, 400 malformed client id, 404 unknown client', async () => {
    for (const [verb, p] of ROUTES) {
      expect((await call(verb, `${BASE}${p}`).send({ title: 'x' })).status).toBe(401);
      expect((await call(verb, `${BASE}${p}`, MENTOR).send({ title: 'x' })).status).toBe(403);
      expect((await call(verb, `/api/admin/enterprise-clients/not-a-uuid/portal${p}`, REVENUE).send({ title: 'x' })).status).toBe(400);
      mockIntakeFind.mockResolvedValueOnce(null);
      const unknown = verb === 'post' && p === '/files' ? call(verb, `${BASE}${p}`, REVENUE).attach('file', PDF, 'a.pdf') : call(verb, `${BASE}${p}`, REVENUE).send({ title: 'x', clientVisible: true });
      expect((await unknown).status).toBe(404);
    }
    expect(Object.values(mockSvc).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('share: no business account yet is 409; internal unless clientVisible=true; admin id from the token', async () => {
    mockIntakeFind.mockResolvedValueOnce(row({ org_id: null }));
    expect((await call('post', `${BASE}/files`, REVENUE).attach('file', PDF, 'scope.pdf')).status).toBe(409);
    expect((await call('post', `${BASE}/files`, REVENUE).attach('file', PDF, 'scope.pdf')).status).toBe(201);
    expect(mockSvc.staffShare.mock.calls[0][0]).toBe('org-1');
    expect(mockSvc.staffShare.mock.calls[0][1]).toBe('a1');
    expect(mockSvc.staffShare.mock.calls[0][3]).toEqual({ requestId: null, clientVisible: false });
    await call('post', `${BASE}/files`, REVENUE).field('clientVisible', 'true').field('requestId', RID).attach('file', PDF, 'scope.pdf');
    expect(mockSvc.staffShare.mock.calls[1][3]).toEqual({ requestId: RID, clientVisible: true });
  });

  it('requests and visibility go to the service with the resolved company; bad bodies 400', async () => {
    mockSvc.createRequest.mockResolvedValue({ created: true, request: { id: RID } });
    mockSvc.setFileVisibility.mockResolvedValue({ id: RID, clientVisible: true });
    await call('post', `${BASE}/requests`, REVENUE).send({ title: 'Pay apps', clientKey: 'k' });
    expect(mockSvc.createRequest).toHaveBeenCalledWith('org-1', { title: 'Pay apps', clientKey: 'k' });
    await call('patch', `${BASE}/files/${RID}`, REVENUE).send({ clientVisible: true });
    expect(mockSvc.setFileVisibility).toHaveBeenCalledWith('org-1', RID, true);
    for (const [verb, p, body] of [['post', '/requests', {}], ['patch', `/files/${RID}`, { clientVisible: 'yes' }], ['patch', `/requests/${RID}`, {}]] as const) {
      expect((await call(verb, `${BASE}${p}`, REVENUE).send(body)).status).toBe(400);
    }
    expect((await call('get', `${BASE}/files/not-a-uuid/download`, REVENUE)).status).toBe(400);
  });
});
