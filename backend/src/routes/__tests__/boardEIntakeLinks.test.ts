/**
 * EI2 (CC-20261205-sch1): GET /api/board/e-intake/:id/links. What the card's three buttons point at: the Basecamp list
 * (or project), the Enterprise record, and whether the Command Center can open. Ali only, nothing signed, nothing minted.
 */
const mockFindByPk = jest.fn();
const mockDemo = jest.fn();
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: (...a: any[]) => mockFindByPk(...a) } }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSync', () => ({ stageOf: () => 'Interviewed' }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeDemo', () => ({ clientDemoView: (...a: any[]) => mockDemo(...a) }));
jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ frontendUrl: 'https://enterprise.colaberry.ai/', enterpriseIntakeBcProjectId: '49670056' }));

import express from 'express';
import request from 'supertest';
import routes from '../board/boardEIntakeRoutes';

const ID = '11111111-2222-4333-8444-555555555555';
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, isApprover: true, govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const ROW = { id: ID, company: 'Middlesex Glass', bc_todolist_id: '9001', bc_project_id: null };
const get = (id: string, email: string | null = 'ali@colaberry.com') => {
  const r = request(app).get(`/api/board/e-intake/${id}/links`);
  return email ? r.set('x-board-email', email) : r;
};

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.E_INTAKE_VIEWERS;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockFindByPk.mockResolvedValue(ROW);
  mockDemo.mockResolvedValue({ state: 'ready', message: 'ready', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null });
});

describe('GET /:id/links', () => {
  it('happy path: the Basecamp list, the Enterprise record and a ready Command Center; no-store', async () => {
    const res = await get(ID);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      ticket: { url: 'https://3.basecamp.com/3945211/buckets/49670056/todolists/9001', label: 'Basecamp list' },
      record: { url: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}` },
      commandCenter: { available: true, reason: null },
    });
  });
  it('nothing is minted: the demo state is read with links:false and no signed link is returned', async () => {
    mockDemo.mockResolvedValue({ state: 'ready', message: 'ready', commandCenterUrl: 'https://x/cc?token=SIGNED', demoUrl: 'https://x/d?token=SIGNED', linkExpiresAt: 'z' });
    const res = await get(ID);
    expect(mockDemo).toHaveBeenCalledWith(ROW, expect.any(Date), { links: false });
    expect(JSON.stringify(res.body)).not.toContain('token=');
  });
  it('no list but a project: the ticket button is the Basecamp project', async () => {
    mockFindByPk.mockResolvedValue({ ...ROW, bc_todolist_id: null, bc_project_id: '777' });
    expect((await get(ID)).body.ticket).toEqual({ url: 'https://3.basecamp.com/3945211/projects/777', label: 'Basecamp project' });
  });
  it('neither: ticket is null', async () => {
    mockFindByPk.mockResolvedValue({ ...ROW, bc_todolist_id: null, bc_project_id: null });
    expect((await get(ID)).body.ticket).toBeNull();
  });
  it('a Command Center not ready yet carries the reason', async () => {
    mockDemo.mockResolvedValue({ state: 'building', message: 'The Command Center is still being built.', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null });
    expect((await get(ID)).body.commandCenter).toEqual({ available: false, reason: 'The Command Center is still being built.' });
  });
  it('idempotent: two reads give the same answer', async () => {
    expect((await get(ID)).body).toEqual((await get(ID)).body);
  });
  it('a malformed or unknown id is 404 and reads nothing more', async () => {
    expect((await get('not-a-uuid')).status).toBe(404);
    expect(mockFindByPk).not.toHaveBeenCalled();
    mockFindByPk.mockResolvedValue(null);
    expect((await get(ID)).status).toBe(404);
    expect(mockDemo).not.toHaveBeenCalled();
  });
  it('Ali only: an approver 403, no sign-in 401, and nothing is read', async () => {
    expect((await get(ID, 'kes@colaberry.com')).status).toBe(403);
    expect((await get(ID, null)).status).toBe(401);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });
  it('failure: the demo read throwing is a logged 500 with one safe sentence', async () => {
    mockDemo.mockRejectedValue(Object.assign(new Error('pg down: password=xyz'), { name: 'ConnectionError' }));
    const res = await get(ID);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(String(errSpy.mock.calls[0][0])).toContain('board_e_intake_link_targets_failed');
  });
});
