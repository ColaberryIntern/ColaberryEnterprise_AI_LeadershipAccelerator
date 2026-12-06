jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockStudentFor = jest.fn(), mockMagic = jest.fn(), mockStart = jest.fn(), mockApprove = jest.fn(), mockExchange = jest.fn();
jest.mock('../../services/board/schoolAccess', () => ({ schoolStudentFor: (...a: unknown[]) => mockStudentFor(...a) }));
jest.mock('../../services/participantService', () => ({ requestMagicLink: (...a: unknown[]) => mockMagic(...a) }));
jest.mock('../../services/board/schoolHandoff', () => ({
  startSchoolSignIn: (...a: unknown[]) => mockStart(...a), approveSchoolHandoff: (...a: unknown[]) => mockApprove(...a),
  exchangeSchoolCode: (...a: unknown[]) => mockExchange(...a),
}));
jest.mock('../campusRoutes', () => ({ logFailure: jest.fn() }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router, { startTiming, holdUntil } from '../board/boardSchoolAuthRoutes';
import { requireSchoolStudent } from '../board/boardSchoolGuard';

/** SE1.1 (CC-20261205-sch1): SYNAPSE School sign-in routes through real Express routing (services mocked). */
const app = express();
app.use(express.json());
app.use(router);

const STATE = 'e'.repeat(48);
const HID = '00000001-0000-4000-8000-000000000000';
const portal = (o: object = {}) => ({ Authorization: `Bearer ${jwt.sign({ sub: 'enr1', email: 'ada@example.com', cohort_id: 'c1', role: 'participant', ...o }, 'test-secret')}` });

beforeEach(() => { jest.clearAllMocks(); startTiming.floorMs = 0; });

describe('POST /api/board/school/signin/start', () => {
  it('sent and refused give a byte-identical answer (no account probing)', async () => {
    mockStart.mockResolvedValueOnce('sent').mockResolvedValueOnce('refused');
    const a = await request(app).post('/api/board/school/signin/start').send({ email: 'Paid@Example.com', state: STATE });
    const b = await request(app).post('/api/board/school/signin/start').send({ email: 'free@example.com', state: STATE });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.text).toBe(b.text);
    expect(mockStart.mock.calls[0].slice(0, 2)).toEqual(['paid@example.com', STATE]);
  });

  it('wires the entitlement check and the PORTAL magic link (same email the website sends)', async () => {
    mockStart.mockImplementation(async (email: string, _s: string, deps: any) => {
      mockStudentFor.mockResolvedValue({ enrollmentId: 'enr1' });
      mockMagic.mockResolvedValue({ success: true });
      expect(await deps.isEntitled(email)).toBe(true);
      expect(await deps.sendMagicLink(email, `/portal/synapse/connect/${HID}`)).toBe(true);
      return 'sent';
    });
    await request(app).post('/api/board/school/signin/start').send({ email: 'ada@example.com', state: STATE }).expect(200);
    expect(mockMagic).toHaveBeenCalledWith('ada@example.com', `/portal/synapse/connect/${HID}`);
  });

  it('400 on malformed input, 503 when the email could not be sent or a store fails', async () => {
    for (const body of [{}, { email: 'nope', state: STATE }, { email: 'a@b.co', state: 'XYZ' }, { email: 'a@b.co', state: STATE, extra: 1 }]) {
      expect((await request(app).post('/api/board/school/signin/start').send(body)).status).toBe(400);
    }
    mockStart.mockResolvedValueOnce('failed');
    expect((await request(app).post('/api/board/school/signin/start').send({ email: 'x1@example.com', state: STATE })).status).toBe(503);
    mockStart.mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }));
    expect((await request(app).post('/api/board/school/signin/start').send({ email: 'x2@example.com', state: STATE })).status).toBe(503);
  });

  it('is limited per EMAIL (5/min), not per IP: one student hammering does not lock out a classmate', async () => {
    mockStart.mockResolvedValue('sent');
    for (let i = 0; i < 5; i++) await request(app).post('/api/board/school/signin/start').send({ email: 'loop@example.com', state: STATE }).expect(200);
    expect((await request(app).post('/api/board/school/signin/start').send({ email: 'loop@example.com', state: STATE })).status).toBe(429);
    expect((await request(app).post('/api/board/school/signin/start').send({ email: 'classmate@example.com', state: STATE })).status).toBe(200);
  });
});

describe('B3: signin/start takes the same minimum time for a stranger and a real student', () => {
  it('a refused email (instant) and a sent one (slow mail) both answer no sooner than the floor', async () => {
    startTiming.floorMs = 400;
    mockStart.mockResolvedValueOnce('refused')
      .mockImplementationOnce(() => new Promise((r) => setTimeout(() => r('sent'), 150)));
    const times: number[] = [];
    for (const email of ['stranger@example.com', 'paid@example.com']) {
      const t0 = Date.now();
      await request(app).post('/api/board/school/signin/start').send({ email, state: STATE }).expect(200);
      times.push(Date.now() - t0);
    }
    expect(Math.min(...times)).toBeGreaterThanOrEqual(395); // setTimeout may fire ~1 ms early
  });
  it('holdUntil waits only the remainder, and not at all once the floor has passed', async () => {
    const sleep = jest.fn(async () => undefined);
    await holdUntil(1000, 1500, () => 1200, sleep);
    expect(sleep).toHaveBeenCalledWith(1300);
    sleep.mockClear();
    await holdUntil(1000, 1500, () => 2600, sleep);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('POST /api/portal/synapse/handoff/:id', () => {
  it('a signed-in portal student gets the code and the vscode:// link, never cached', async () => {
    mockApprove.mockResolvedValue({ code: 'ABCD2345' });
    const r = await request(app).post(`/api/portal/synapse/handoff/${HID}`).set(portal()).expect(200);
    expect(r.body).toEqual({ code: 'ABCD2345', vscodeUrl: 'vscode://ali-local.tab-board/auth?code=ABCD2345' });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(mockApprove).toHaveBeenCalledWith(HID, 'ada@example.com'); // the PORTAL session's email, never a body field
  });
  it('401 without a portal session, 403 for a board token or read-only "view as member", 404 for a bad id, 410 when used', async () => {
    expect((await request(app).post(`/api/portal/synapse/handoff/${HID}`)).status).toBe(401);
    expect((await request(app).post(`/api/portal/synapse/handoff/${HID}`).set(portal({ role: 'board' }))).status).toBe(403);
    expect((await request(app).post(`/api/portal/synapse/handoff/${HID}`).set(portal({ read_only: true }))).status).toBe(403);
    expect((await request(app).post('/api/portal/synapse/handoff/not-a-uuid').set(portal())).status).toBe(404);
    mockApprove.mockResolvedValue(null);
    expect((await request(app).post(`/api/portal/synapse/handoff/${HID}`).set(portal())).status).toBe(410);
    expect(mockApprove).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/board/school/signin/exchange', () => {
  it('returns the session for a right code, 401 one sentence otherwise, 400 malformed, 503 on store failure', async () => {
    mockExchange.mockResolvedValueOnce({ token: 't', email: 'ada@example.com', expiresAt: '2027-01-06T00:00:00.000Z' }).mockResolvedValueOnce(null);
    const ok = await request(app).post('/api/board/school/signin/exchange').send({ state: STATE, code: 'ABCD2345' }).expect(200);
    expect(ok.body.token).toBe('t'); expect(ok.headers['cache-control']).toBe('no-store');
    expect((await request(app).post('/api/board/school/signin/exchange').send({ state: STATE, code: 'ABCD2345' })).status).toBe(401);
    expect((await request(app).post('/api/board/school/signin/exchange').send({ state: STATE })).status).toBe(400);
    mockExchange.mockRejectedValueOnce(new Error('db'));
    expect((await request(app).post('/api/board/school/signin/exchange').send({ state: 'f'.repeat(48), code: 'ABCD2345' })).status).toBe(503);
  });
});

describe('requireSchoolStudent', () => {
  const guarded = express();
  guarded.use((req, _res, next) => { (req as any).board = JSON.parse(String(req.headers['x-board'] || '{}')); next(); });
  guarded.get('/x', requireSchoolStudent, (_req, res) => { res.json({ ok: true }); });
  it('lets a student through and answers 401 access_ended for anyone else', async () => {
    await request(guarded).get('/x').set('x-board', JSON.stringify({ email: 'a@b.co', student: { enrollmentId: 'e1', cohortId: 'c1', activeProjectId: null } })).expect(200);
    const r = await request(guarded).get('/x').set('x-board', JSON.stringify({ email: 'a@b.co', known: true }));
    expect(r.status).toBe(401); expect(r.body.reason).toBe('access_ended');
  });
});
