jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBriefing = jest.fn();
const mockSchedule = jest.fn();
const mockSaveSchedule = jest.fn();
const mockThresholds = jest.fn();
const mockSaveThresholds = jest.fn();
const mockChanges = jest.fn();
jest.mock('../../../services/admissionsOps/briefing/briefingService', () => ({ ...jest.requireActual('../../../services/admissionsOps/briefing/briefingService'),
  briefingFor: (...a: unknown[]) => mockBriefing(...a), readSchedule: () => mockSchedule(), saveSchedule: (...a: unknown[]) => mockSaveSchedule(...a) }));
jest.mock('../../../services/admissionsOps/alerts/thresholds', () => ({ ...jest.requireActual('../../../services/admissionsOps/alerts/thresholds'),
  readThresholds: () => mockThresholds(), saveThresholds: (...a: unknown[]) => mockSaveThresholds(...a) }));
jest.mock('../../../services/admissionsOps/alerts/settingAudit', () => ({ listSettingChanges: () => mockChanges() }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsBriefingRoutes';
import { DEFAULT_THRESHOLDS } from '../../../services/admissionsOps/alerts/thresholds';

/** AO8.3 the briefing and settings routes through real Express routing (services mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { sub: '11111111-1111-4111-8111-111111111111', role: 'admin', mgmt_role: 'owner', email: 'ali@colaberry.com' };
const TAIWO = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'taiwo@colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'support', email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const BASE = '/api/admin/admissions-ops';
let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockSchedule.mockResolvedValue({ time: '07:30', recipients: ['taiwo@colaberry.com'] }); mockThresholds.mockResolvedValue(DEFAULT_THRESHOLDS); mockChanges.mockResolvedValue([]);
});
afterEach(() => errSpy.mockRestore());

describe('AO8.3 briefing and settings routes', () => {
  it('GET /briefing is the signed-in person own briefing; null when none; 403 without the section', async () => {
    mockBriefing.mockResolvedValueOnce({ body: { day: '2026-11-30', total: 0, by_section: [], start_with: [], headline: 'Nothing needs you this morning. No alert is open.' }, created_at: '2026-11-30T13:30:00.000Z' }).mockResolvedValueOnce(null);
    expect((await request(app).get(`${BASE}/briefing`).set(as(TAIWO))).body.briefing.body.total).toBe(0);
    expect(mockBriefing.mock.calls[0][0]).toBe('taiwo@colaberry.com');
    expect((await request(app).get(`${BASE}/briefing`).set(as(TAIWO))).body).toEqual({ briefing: null, schedule_time: '07:30' });
    expect((await request(app).get(`${BASE}/briefing`).set(as(NO_SECTION))).status).toBe(403);
  });
  it('settings: anyone with the section reads them, may_edit says who can change them', async () => {
    expect((await request(app).get(`${BASE}/settings/alerts`).set(as(TAIWO))).body).toMatchObject({ may_edit: false, thresholds: DEFAULT_THRESHOLDS });
    expect((await request(app).get(`${BASE}/settings/alerts`).set(as(OWNER))).body.may_edit).toBe(true);
  });
  it('PUT: an owner saves (audited by the service, with the editor); a section holder and the agent are refused; bad values are 400', async () => {
    mockSaveThresholds.mockImplementation(async (t: unknown) => t);
    expect((await request(app).put(`${BASE}/settings/thresholds`).set(as(OWNER)).send({ ...DEFAULT_THRESHOLDS, inactive_days: 10 })).status).toBe(200);
    expect(mockSaveThresholds).toHaveBeenCalledWith({ ...DEFAULT_THRESHOLDS, inactive_days: 10 }, 'ali@colaberry.com', OWNER.sub);
    expect((await request(app).put(`${BASE}/settings/thresholds`).set(as(TAIWO)).send(DEFAULT_THRESHOLDS)).status).toBe(403);
    expect((await request(app).put(`${BASE}/settings/thresholds`).set(as(OWNER)).set('X-Ops-Actor', 'agent').send(DEFAULT_THRESHOLDS)).status).toBe(403);
    expect((await request(app).put(`${BASE}/settings/thresholds`).set(as(OWNER)).send({ ...DEFAULT_THRESHOLDS, inactive_days: 0 })).status).toBe(400);
    mockSaveSchedule.mockResolvedValue({ time: '08:00', recipients: ['taiwo@colaberry.com'] });
    expect((await request(app).put(`${BASE}/settings/briefing`).set(as(OWNER)).send({ time: '08:00', recipients: ['taiwo@colaberry.com'] })).body.schedule.time).toBe('08:00');
    expect((await request(app).put(`${BASE}/settings/briefing`).set(as(OWNER)).send({ time: '8am', recipients: [] })).status).toBe(400);
    // Outside the job window (05:00 to 11:45 Central) a briefing would never be stored: refused, saying why.
    const late = await request(app).put(`${BASE}/settings/briefing`).set(as(OWNER)).send({ time: '13:00', recipients: [] });
    expect([late.status, late.body.error]).toEqual([400, 'The briefing time must be between 05:00 and 11:30 Central (the job runs every 15 minutes in that window).']);
    expect((await request(app).put(`${BASE}/settings/briefing`).set(as(OWNER)).send({ time: '04:59', recipients: [] })).status).toBe(400);
    expect(mockSaveSchedule).toHaveBeenCalledTimes(1);
    expect(mockSaveThresholds).toHaveBeenCalledTimes(1);
  });
});
