jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockList = jest.fn();
const mockBuild = jest.fn();
const mockRun = jest.fn();
jest.mock('../../../services/admissionsOps/reports/reportsOverview', () => ({ listReports: (...a: unknown[]) => mockList(...a), buildRun: (...a: unknown[]) => mockBuild(...a), runWithComparison: (...a: unknown[]) => mockRun(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsReportsRoutes';
import { REPORTS } from '../../../services/admissionsOps/reports/reportCatalog';

/** AO8.1 the Reports routes through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'ali@colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'support', email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-11-29T18:00:00.000Z';
const FIG = { key: 'registrations', label: 'Registrations', value: 40, unit: 'count', kind: 'period', source: 'app.colaberry', pulled_at: AT, note: null };
const RUN = { id: 'r1', report: 'enrollment_conversion', period_key: 'W2026-11-23', period_start: '2026-11-23', period_end: '2026-11-29', status: 'built', figures: [FIG], built_by: 'ali@colaberry.com', built_at: AT, approved_by: null, approved_at: null };
const BASE = '/api/admin/admissions-ops/reports';
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO8.1 Reports routes', () => {
  it('GET lists all 13; 403 without the section; a figure without a source breaks the contract', async () => {
    mockList.mockResolvedValue(REPORTS.map((r) => ({ id: r.id, title: r.title, cadences: r.cadences, needs: r.needs, latest: null })));
    expect((await request(app).get(BASE).set(as(OWNER))).status).toBe(200);
    expect((await request(app).get(BASE).set(as(NO_SECTION))).status).toBe(403);
    mockRun.mockResolvedValue({ def: REPORTS[1], run: { ...RUN, figures: [{ ...FIG, source: '' }] }, previous: { key: 'W2026-11-16', label: 'Week of Nov 16' }, comparison: [] });
    expect((await request(app).get(`${BASE}/enrollment_conversion/runs/W2026-11-23`).set(as(OWNER))).status).toBe(500);
  });
  it('POST builds as the person; the agent is refused; an unknown report is 404; a bad body or period is 400', async () => {
    mockBuild.mockResolvedValueOnce({ ok: true, run: RUN, created: true, frozen: false }).mockResolvedValueOnce({ ok: false, reason: 'bad_period' });
    expect((await request(app).post(`${BASE}/enrollment_conversion/runs`).set(as(OWNER)).send({ cadence: 'weekly' })).body).toMatchObject({ created: true, run: { id: 'r1' } });
    expect(mockBuild).toHaveBeenCalledWith('enrollment_conversion', 'weekly', null, 'ali@colaberry.com', expect.any(Date));
    expect((await request(app).post(`${BASE}/enrollment_conversion/runs`).set(as(OWNER)).send({ cadence: 'weekly', period_key: 'D2026-11-29' })).status).toBe(400);
    expect((await request(app).post(`${BASE}/enrollment_conversion/runs`).set(as(OWNER)).set('X-Ops-Actor', 'agent').send({ cadence: 'weekly' })).status).toBe(403);
    expect((await request(app).post(`${BASE}/nope/runs`).set(as(OWNER)).send({ cadence: 'weekly' })).status).toBe(404);
    expect((await request(app).post(`${BASE}/enrollment_conversion/runs`).set(as(OWNER)).send({ cadence: 'hourly' })).status).toBe(400);
    expect(mockBuild).toHaveBeenCalledTimes(2);
  });
  it('GET a run: 200 with the comparison; 404 when not built; 400 a malformed period before anything is read', async () => {
    mockRun.mockResolvedValueOnce({ def: REPORTS[1], run: RUN, previous: { key: 'W2026-11-16', label: 'Week of Nov 16' },
      comparison: [{ key: 'registrations', label: 'Registrations', unit: 'count', current: 40, previous: 30, change: 10, basis: 'both periods built from the source' }] }).mockResolvedValueOnce(null);
    expect((await request(app).get(`${BASE}/enrollment_conversion/runs/W2026-11-23`).set(as(OWNER))).body.comparison[0].change).toBe(10);
    expect((await request(app).get(`${BASE}/enrollment_conversion/runs/W2026-11-16`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).get(`${BASE}/enrollment_conversion/runs/2026-11`).set(as(OWNER))).status).toBe(400);
    expect(mockRun).toHaveBeenCalledTimes(2);
  });
});
