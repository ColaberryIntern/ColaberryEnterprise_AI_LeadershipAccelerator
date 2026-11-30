jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockSave = jest.fn();
const mockCurrent = jest.fn();
const mockList = jest.fn();
jest.mock('../../../services/admissionsOps/today/targets', () => {
  const actual = jest.requireActual('../../../services/admissionsOps/today/targets');
  return { ...actual, saveTarget: (...a: unknown[]) => mockSave(...a), currentTarget: (...a: unknown[]) => mockCurrent(...a), listTargets: (...a: unknown[]) => mockList(...a) };
});

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsTargetsRoutes';

/** AO5.2 the target routes through real Express routing (the store mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'ali@example.test' };
const LEAD = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'taiwo@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const PATH = '/api/admin/admissions-ops/targets';
const future = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const BODY = { label: 'Next month', target: 120, starts_on: future(-1), ends_on: future(25), assumed_rate: 0.1 };
const ROW = { id: 't1', ...BODY, set_by: 'ali@example.test', set_at: '2026-12-01T00:00:00.000Z', note: null };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); mockList.mockResolvedValue([]); mockCurrent.mockResolvedValue(null); });
afterEach(() => errSpy.mockRestore());

describe('AO5.2 POST /targets', () => {
  it('leadership saves; who set it comes from the token, never the body', async () => {
    mockSave.mockResolvedValue(ROW);
    const r = await request(app).post(PATH).set(as(OWNER)).send(BODY);
    expect(r.status).toBe(200);
    expect(mockSave).toHaveBeenCalledWith(BODY, 'ali@example.test');
  });
  it('a lead with the section, the agent, and anyone without the section are refused (403); nothing is saved', async () => {
    expect((await request(app).post(PATH).set(as(LEAD)).send(BODY)).status).toBe(403);
    expect((await request(app).post(PATH).set({ ...as(OWNER), 'X-Ops-Actor': 'agent' }).send(BODY)).status).toBe(403);
    expect((await request(app).post(PATH).set(as(NO_SECTION)).send(BODY)).status).toBe(403);
    expect(mockSave).not.toHaveBeenCalled();
  });
  it('invalid input is a 400 that names the problem; a write failure is a 500 that says nothing was saved', async () => {
    const bad = await request(app).post(PATH).set(as(OWNER)).send({ ...BODY, ends_on: future(-30), starts_on: future(-40) });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('The period must end today or later.');
    expect((await request(app).post(PATH).set(as(OWNER)).send({ ...BODY, set_by: 'someone' })).status).toBe(400);
    mockSave.mockRejectedValue(new Error('db'));
    expect((await request(app).post(PATH).set(as(OWNER)).send(BODY)).body.error).toBe('The target was not saved.');
  });
});

describe('AO5.2 GET /targets', () => {
  it('returns the current target, the history and whether the caller may edit', async () => {
    mockCurrent.mockResolvedValue(ROW); mockList.mockResolvedValue([ROW]);
    expect((await request(app).get(PATH).set(as(OWNER))).body).toMatchObject({ current: { id: 't1' }, history: [{ id: 't1' }], may_edit: true });
    expect((await request(app).get(PATH).set(as(LEAD))).body.may_edit).toBe(false);
    expect((await request(app).get(PATH).set(as(NO_SECTION))).status).toBe(403);
  });
});
