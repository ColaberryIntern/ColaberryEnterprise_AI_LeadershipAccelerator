jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockBuild = jest.fn();
const mockCheck = jest.fn();
jest.mock('../../../services/admissionsOps/support/supportOverview', () => ({ buildSupport: (...a: unknown[]) => mockBuild(...a), checkOne: (...a: unknown[]) => mockCheck(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsSupportRoutes';

/** AO7.1 GET /support and GET /support/check/:ref through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const REF = '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b';
const CHECK = { enrollment_id: REF, first_failed: 'activation', result: 'failed', resolution: 'Activate, then reply with login steps on the existing ticket', steps: [
  { step: 'payment', label: 'Payment', source: 'paysimple', state: 'passed', detail: 'PaySimple charge on file.' },
  { step: 'enrollment', label: 'Enrollment', source: 'app_colaberry', state: 'passed', detail: 'Registration on file (active).' },
  { step: 'activation', label: 'Activation', source: 'app_colaberry', state: 'failed', detail: 'Portal access was never granted.' }] };
const PAYLOAD = { generated_at: '2026-11-29T18:00:00.000Z', zendesk: { state: 'not_connected', needs: 'A Zendesk API token with read scope', pulled_at: null, unread: null, total: null, tickets: [] }, tickets: [], by_type: [],
  paid_without_access: { count: 0, window_days: 90, students: [] }, procedure: [{ step: 'Payment', does: 'a' }, { step: 'Enrollment', does: 'b' }, { step: 'Activation', does: 'c' }, { step: 'Reply', does: 'd' }], rule: 'r' };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO7.1 GET /support', () => {
  it('200 validated; 403 without the section; 500 leaks nothing', async () => {
    mockBuild.mockResolvedValue(PAYLOAD);
    expect((await request(app).get('/api/admin/admissions-ops/support').set(as(OWNER))).status).toBe(200);
    expect((await request(app).get('/api/admin/admissions-ops/support').set(as(NO_SECTION))).status).toBe(403);
    mockBuild.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get('/api/admin/admissions-ops/support').set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
  it('AO10.3 a connected Zendesk block passes the contract; a ticket without a link url breaks it', async () => {
    const zd = { state: 'connected', needs: 'n', pulled_at: '2026-11-29T18:00:00.000Z', unread: null, total: 1, tickets: [
      { id: 5001, subject: 'Cannot log in', status: 'open', updated_at: '2026-11-29T15:00:00.000Z', requester: 'Marcus Bell', url: 'https://acme.zendesk.com/agent/tickets/5001', student: { enrollment_id: REF, link: '/x' } }] };
    mockBuild.mockResolvedValue({ ...PAYLOAD, zendesk: zd });
    expect((await request(app).get('/api/admin/admissions-ops/support').set(as(OWNER))).status).toBe(200);
    mockBuild.mockResolvedValue({ ...PAYLOAD, zendesk: { ...zd, tickets: [{ ...zd.tickets[0], url: 'not a url' }] } });
    expect((await request(app).get('/api/admin/admissions-ops/support').set(as(OWNER))).status).toBe(500);
  });
  it('a check missing a step breaks the contract in development', async () => {
    mockBuild.mockResolvedValue({ ...PAYLOAD, paid_without_access: { count: 1, window_days: 90, students: [{ enrollment_id: REF, name: 'M', link: 'l', open_tickets: 0, check: { ...CHECK, steps: CHECK.steps.slice(0, 2) } }] } });
    expect((await request(app).get('/api/admin/admissions-ops/support').set(as(OWNER))).status).toBe(500);
  });
});

describe('AO7.1 GET /support/check/:ref', () => {
  it('200 names the failed step and its source; 404 unknown; 400 malformed before anything is read', async () => {
    mockCheck.mockResolvedValueOnce(CHECK).mockResolvedValueOnce(null);
    const r = await request(app).get(`/api/admin/admissions-ops/support/check/${REF}`).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ first_failed: 'activation', steps: [{}, {}, { source: 'app_colaberry', state: 'failed' }] });
    expect((await request(app).get(`/api/admin/admissions-ops/support/check/${REF}`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).get('/api/admin/admissions-ops/support/check/not-a-uuid').set(as(OWNER))).status).toBe(400);
    expect(mockCheck).toHaveBeenCalledTimes(2);
  });
});
