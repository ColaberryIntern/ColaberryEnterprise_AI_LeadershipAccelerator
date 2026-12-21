jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
jest.mock('../../../services/admissionsOps/admissions/admissionsOverview', () => ({ buildAdmissions: (...a: unknown[]) => mockBuild(...a) }));
const mockRegistrants = jest.fn();
jest.mock('../../../services/admissionsOps/admissions/openHouseRegistrants', () => ({ buildOpenHouseRegistrants: (...a: unknown[]) => mockRegistrants(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsAdmissionsRoutes';

/** AO6.1 GET /admissions through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-12-02T16:00:00.000Z';
const PAYLOAD = {
  generated_at: AT, period: { label: 'Last 30 days', starts_on: '2026-11-03', ends_on: '2026-12-02', from_target: false },
  counts: [{ key: 'registrations', label: 'Registered', value: 1, source: 'app_colaberry', pulled_at: AT, link: null }],
  lifecycle: [{ stage: 'Lead and opportunity', system: 'ghl', value: null, pulled_at: null, note: 'Not read' }],
  pipeline: { source: 'app_colaberry', pulled_at: AT, link: '/admin/pipeline', note: 'n', stages: [] },
  ghl_pipeline: { source: 'ghl', pulled_at: null, pipeline: 'Admissions Pipeline', total: null, stages: [], unread: 'GHL did not answer (UpstreamUnavailable)' },
  exceptions: [], follow_ups: [], open_house: { source: 'app_colaberry', pulled_at: AT, events: [] }, not_read: [], sources: { app_colaberry: null },
};
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO6.1 GET /admissions', () => {
  it('200 with the validated overview for a holder of the section; 403 without it', async () => {
    mockBuild.mockResolvedValue(PAYLOAD);
    const r = await request(app).get('/api/admin/admissions-ops/admissions').set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body.lifecycle[0]).toMatchObject({ system: 'ghl', value: null });
    expect(r.body.ghl_pipeline).toMatchObject({ total: null, unread: 'GHL did not answer (UpstreamUnavailable)' });
    expect((await request(app).get('/api/admin/admissions-ops/admissions').set(as(NO_SECTION))).status).toBe(403);
  });
  it('a failure is a 500 that leaks nothing', async () => {
    mockBuild.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get('/api/admin/admissions-ops/admissions').set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});

describe('GET /open-house/registrants (board request a7cc9323)', () => {
  const URL = '/api/admin/admissions-ops/open-house/registrants';
  const TAIWO = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents', 'admissions_ops'] };
  const LIST = {
    generated_at: AT, event: { event_id: 'oh-1217', name: 'Open House', starts_at: '2026-12-18T00:00:00.000Z' },
    eventbrite_status: 'ok', phones_status: 'ok',
    registrants: [
      { name: 'Ada Lane', email: 'ada@example.test', phone: '555-0101', registered_via: 'both', registered_at: AT },
      { name: null, email: 'eb@example.test', phone: null, registered_via: 'eventbrite', registered_at: null },
    ],
  };

  it('200 with names, emails and phones for an admin holding admissions_ops (Taiwo\'s shape), never cached', async () => {
    mockRegistrants.mockResolvedValue(LIST);
    const r = await request(app).get(URL).set(as(TAIWO));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.registrants[0]).toMatchObject({ email: 'ada@example.test', phone: '555-0101', registered_via: 'both' });
    expect(r.body.registrants[1]).toMatchObject({ name: null, phone: null });
  });

  it('refuses no login (401), an admin without the section (403) and a non-admin role (403), without reading anything', async () => {
    mockRegistrants.mockResolvedValue(LIST);
    expect((await request(app).get(URL)).status).toBe(401);
    expect((await request(app).get(URL).set(as(NO_SECTION))).status).toBe(403);
    expect((await request(app).get(URL).set(as({ role: 'sales', mgmt_role: 'owner' }))).status).toBe(403);
    expect(mockRegistrants).not.toHaveBeenCalled();
  });

  it('a failure is a 500 that leaks nothing', async () => {
    mockRegistrants.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get(URL).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});
