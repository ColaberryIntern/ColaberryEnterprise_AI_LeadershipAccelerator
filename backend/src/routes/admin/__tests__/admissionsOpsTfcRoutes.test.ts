jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockUpload = jest.fn();
const mockLatest = jest.fn();
const mockHistory = jest.fn();
jest.mock('../../../services/admissionsOps/tfc/tfcStore', () => {
  const actual = jest.requireActual('../../../services/admissionsOps/tfc/tfcStore');
  return { ...actual, uploadSnapshot: (...a: unknown[]) => mockUpload(...a), latestSnapshot: () => mockLatest(), snapshotHistory: () => mockHistory() };
});

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsTfcRoutes';
import { CorruptSnapshot } from '../../../services/admissionsOps/tfc/tfcStore';

/** AO6.4 GET /tfc-audit and POST /tfc-audit/uploads through real Express routing (the store mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const META = { id: 's-1', file_name: 'tfc.csv', as_of: '2026-12-01', row_count: 1, uploaded_by: 'owner@example.test', uploaded_at: '2026-12-01T12:00:00.000Z' };
const ACCOUNT = { row: 2, account_id: null, student: 'A', email: 'a@example.test', contract_status: 'cancelled', initiated_by: 'tfc', reason: 'Nonpayment', academic_status: 'active_in_ipbc',
  payment_history: 'x', withdrawal_request: false, previously_extended: false, charge_off: null, tfc_confirmed_on: null };
const GET = '/api/admin/admissions-ops/tfc-audit';
const POST = '/api/admin/admissions-ops/tfc-audit/uploads';
const BODY = { file_name: 'tfc.csv', as_of: '2026-11-20', csv: 'x' };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); mockHistory.mockResolvedValue([META]); });
afterEach(() => errSpy.mockRestore());

describe('AO6.4 GET /tfc-audit', () => {
  it('200 with the notice, with or without a snapshot; no email leaves the endpoint; 403 without the section', async () => {
    mockLatest.mockResolvedValue({ meta: META, accounts: [ACCOUNT] });
    const r = await request(app).get(GET).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body.notice).toMatch(/^Not confirmed by TFC/);
    expect(r.body.accounts[0]).toMatchObject({ student: 'A', charge_off: { state: 'not_confirmed' }, exceptions: [{ id: 'still_in_ipbc' }] });
    expect(JSON.stringify(r.body)).not.toContain('a@example.test');
    mockLatest.mockResolvedValue(null);
    expect((await request(app).get(GET).set(as(OWNER))).body).toMatchObject({ snapshot: null, notice: expect.stringMatching(/^Not confirmed by TFC/) });
    expect((await request(app).get(GET).set(as(NO_SECTION))).status).toBe(403);
  });
  it('a damaged snapshot says so; any other failure leaks nothing', async () => {
    mockLatest.mockRejectedValue(new CorruptSnapshot('s-1'));
    expect((await request(app).get(GET).set(as(OWNER))).body.error).toBe('The latest TFC snapshot is damaged; upload the export again.');
    mockLatest.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get(GET).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});

describe('AO6.4 POST /tfc-audit/uploads', () => {
  it('stores as the person; the same file twice is 200 with created false', async () => {
    mockUpload.mockResolvedValueOnce({ ok: true, created: true, snapshot: META }).mockResolvedValueOnce({ ok: true, created: false, snapshot: META });
    expect((await request(app).post(POST).set(as(OWNER)).send(BODY)).body).toEqual({ ok: true, created: true, snapshot: META });
    expect((await request(app).post(POST).set(as(OWNER)).send(BODY)).body).toEqual({ ok: true, created: false, snapshot: META });
    expect(mockUpload).toHaveBeenCalledWith(BODY, 'owner@example.test');
  });
  it('a malformed file is 400 with the row numbers', async () => {
    mockUpload.mockResolvedValue({ ok: false, errors: [{ row: 3, column: 'contract_status', message: '"Paused" is not one of: active, cancelled, withdrawn, completed.' }], total_errors: 1 });
    const r = await request(app).post(POST).set(as(OWNER)).send(BODY);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ errors: [{ row: 3, column: 'contract_status' }], total_errors: 1 });
  });
  it('the agent is refused; a malformed body, an extra field or a future export date is 400 before anything is stored', async () => {
    expect((await request(app).post(POST).set(as(OWNER)).set('X-Ops-Actor', 'agent').send(BODY)).status).toBe(403);
    expect((await request(app).post(POST).set(as(OWNER)).send({ file_name: 'x' })).status).toBe(400);
    expect((await request(app).post(POST).set(as(OWNER)).send({ ...BODY, send_to_tfc: true })).status).toBe(400);
    expect((await request(app).post(POST).set(as(OWNER)).send({ ...BODY, as_of: '2026-02-30' })).status).toBe(400);
    expect((await request(app).post(POST).set(as(OWNER)).send({ ...BODY, as_of: '2999-01-01' })).body.error).toBe('The export date is in the future.');
    expect((await request(app).post(POST).set(as(NO_SECTION)).send(BODY)).status).toBe(403);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});
