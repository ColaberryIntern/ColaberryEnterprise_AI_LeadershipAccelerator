jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
const mockSend = jest.fn();
jest.mock('../../../services/admissionsOps/reports/weeklyReport', () => ({ buildWeekly: (...a: unknown[]) => mockBuild(...a), sendForApproval: (...a: unknown[]) => mockSend(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsWeeklyReportRoutes';

/** AO8.2 the Weekly Opportunity Report routes through real Express routing (the service mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'ali@colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'support', email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-11-29T18:00:00.000Z';
const BASE = '/api/admin/admissions-ops/reports/weekly-opportunity';
const PAYLOAD = { week: { key: 'W2026-11-23', label: 'Week of Nov 23', start: '2026-11-23', end: '2026-11-29' }, compared_with: 'Week of Nov 16', notice: null,
  counts: [{ key: 'new_leads', label: 'New leads', value: 107, last_week: 90, unit: 'count', source: 'app.colaberry', pulled_at: AT }], happened: [], decisions: [], target: null,
  sources: [{ source: 'app.colaberry', pulled_at: AT }], upcoming: [], approval: null, delivery: 'In-app only' };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO8.2 Weekly Opportunity Report routes', () => {
  it('GET 200; 403 without the section; a notice with no mismatch listed breaks the contract', async () => {
    mockBuild.mockResolvedValue(PAYLOAD);
    expect((await request(app).get(BASE).set(as(OWNER))).status).toBe(200);
    expect((await request(app).get(BASE).set(as(NO_SECTION))).status).toBe(403);
    mockBuild.mockResolvedValue({ ...PAYLOAD, notice: { text: 'Check before sending', mismatches: [] } });
    expect((await request(app).get(BASE).set(as(OWNER))).status).toBe(500);
  });
  it('POST sends for approval as the caller; a second answers already waiting; 500 leaks nothing', async () => {
    mockSend.mockResolvedValueOnce({ approval_id: 'ap-1', created: true, outcome: 'sent_to_approval' }).mockResolvedValueOnce({ approval_id: 'ap-1', created: false, outcome: 'already_waiting' });
    expect((await request(app).post(`${BASE}/send-for-approval`).set(as(OWNER))).body).toEqual({ approval_id: 'ap-1', created: true, outcome: 'sent_to_approval' });
    expect(mockSend.mock.calls[0][0]).toMatchObject({ onBehalfOf: 'ali@colaberry.com', actor: 'person' });
    expect((await request(app).post(`${BASE}/send-for-approval`).set(as(OWNER))).body.outcome).toBe('already_waiting');
    expect((await request(app).post(`${BASE}/send-for-approval`).set(as(NO_SECTION))).status).toBe(403);
    mockSend.mockRejectedValue(new Error('db at 10.0.0.1'));
    expect(JSON.stringify((await request(app).post(`${BASE}/send-for-approval`).set(as(OWNER))).body)).not.toContain('10.0.0.1');
  });
});
