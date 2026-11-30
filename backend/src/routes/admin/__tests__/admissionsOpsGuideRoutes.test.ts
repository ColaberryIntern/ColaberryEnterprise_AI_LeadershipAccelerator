jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockModeRow = jest.fn();
const mockEnabled = jest.fn();
const mockSetMode = jest.fn();
const mockStop = jest.fn();
const mockSetEnabled = jest.fn();
const mockSubscribe = jest.fn();
jest.mock('../../../services/admissionsOps/guide/guideState', () => ({ modeRow: (...a: unknown[]) => mockModeRow(...a), agentEnabled: () => mockEnabled(),
  setMode: (...a: unknown[]) => mockSetMode(...a), stop: (...a: unknown[]) => mockStop(...a), setAgentEnabled: (...a: unknown[]) => mockSetEnabled(...a) }));
jest.mock('../../../services/admissionsOps/guide/guideChannel', () => ({ subscribe: (...a: unknown[]) => mockSubscribe(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsGuideRoutes';

/** AO9.1 the Guide routes through real Express routing (state and channel mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'ali@colaberry.com' };
const TAIWO = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'taiwo@colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'support', email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const BASE = '/api/admin/admissions-ops/agent';
let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockModeRow.mockResolvedValue({ mode: 'answer', run: 0, set_by: null, updated_at: null }); mockEnabled.mockResolvedValue(true);
  mockSubscribe.mockImplementation((_p: string, res: express.Response) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(': connected\n\n'); return () => undefined; });
});
afterEach(() => errSpy.mockRestore());

describe('AO9.1 Guide routes', () => {
  it('the stream is the signed-in person own, resumes from Last-Event-ID, and needs the section', async () => {
    const r = await request(app).get(`${BASE}/stream`).set(as(TAIWO)).set('Last-Event-ID', '41');
    expect([r.status, r.headers['content-type']]).toEqual([200, 'text/event-stream']);
    expect(mockSubscribe).toHaveBeenCalledWith('taiwo@colaberry.com', expect.anything(), 41);
    await request(app).get(`${BASE}/stream`).set(as(TAIWO)).set('Last-Event-ID', 'nonsense');
    expect(mockSubscribe.mock.calls[1][2]).toBeNull();
    expect((await request(app).get(`${BASE}/stream`).set(as(NO_SECTION))).status).toBe(403);
    expect((await request(app).get(`${BASE}/stream`)).status).toBe(401);
  });
  it('mode: may_raise only for owner or admin; Guide for oneself without it is 403; another person needs it; the agent cannot', async () => {
    expect((await request(app).get(`${BASE}/mode`).set(as(TAIWO))).body).toMatchObject({ mode: 'answer', enabled: true, may_raise: false });
    expect((await request(app).get(`${BASE}/mode`).set(as(OWNER))).body.may_raise).toBe(true);
    mockSetMode.mockResolvedValueOnce({ ok: false, reason: 'needs_permission' });
    expect((await request(app).put(`${BASE}/mode`).set(as(TAIWO)).send({ person: 'taiwo@colaberry.com', mode: 'guide' })).status).toBe(403);
    expect(mockSetMode).toHaveBeenCalledWith('taiwo@colaberry.com', 'guide', 'taiwo@colaberry.com', false);
    expect((await request(app).put(`${BASE}/mode`).set(as(TAIWO)).send({ person: 'ali@colaberry.com', mode: 'answer' })).status).toBe(403);
    mockSetMode.mockResolvedValueOnce({ ok: true, mode: 'guide', run: 1 });
    expect((await request(app).put(`${BASE}/mode`).set(as(OWNER)).send({ person: 'Taiwo@Colaberry.com', mode: 'guide' })).body).toEqual({ mode: 'guide', run: 1 });
    expect(mockSetMode).toHaveBeenLastCalledWith('taiwo@colaberry.com', 'guide', 'ali@colaberry.com', true);
    expect((await request(app).put(`${BASE}/mode`).set(as(OWNER)).set('X-Ops-Actor', 'agent').send({ person: 'taiwo@colaberry.com', mode: 'guide' })).status).toBe(403);
    expect((await request(app).put(`${BASE}/mode`).set(as(OWNER)).send({ person: 'taiwo@colaberry.com', mode: 'operate' })).status).toBe(400);
  });
  it('stop: anyone with the section stops themselves; the agent cannot press Stop for a person', async () => {
    mockStop.mockResolvedValue({ mode: 'answer', run: 3 });
    expect((await request(app).post(`${BASE}/stop`).set(as(TAIWO))).body).toEqual({ mode: 'answer', run: 3 });
    expect(mockStop).toHaveBeenCalledWith('taiwo@colaberry.com');
    expect((await request(app).post(`${BASE}/stop`).set(as(TAIWO)).set('X-Ops-Actor', 'agent')).status).toBe(403);
  });
  it('the global switch: owner or admin only; validated; 500 leaks nothing', async () => {
    mockSetEnabled.mockResolvedValueOnce(false);
    expect((await request(app).put(`${BASE}/enabled`).set(as(OWNER)).send({ enabled: false })).body).toEqual({ enabled: false });
    expect(mockSetEnabled).toHaveBeenCalledWith(false, 'ali@colaberry.com');
    expect((await request(app).put(`${BASE}/enabled`).set(as(TAIWO)).send({ enabled: false })).status).toBe(403);
    expect((await request(app).put(`${BASE}/enabled`).set(as(OWNER)).send({ enabled: 'no' })).status).toBe(400);
    mockSetEnabled.mockRejectedValue(new Error('db at 10.0.0.1'));
    expect(JSON.stringify((await request(app).put(`${BASE}/enabled`).set(as(OWNER)).send({ enabled: true })).body)).not.toContain('10.0.0.1');
  });
});
