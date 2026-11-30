jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockOverview = jest.fn();
const mockDocs = jest.fn();
const mockLetter = jest.fn();
const mockNamed = jest.fn();
const mockSaveNamed = jest.fn();
const mockLog = jest.fn();
const mockRecord = jest.fn();
jest.mock('../../../services/admissionsOps/compliance/complianceOverview', () => ({ buildCompliance: (...a: unknown[]) => mockOverview(...a), buildDocuments: (...a: unknown[]) => mockDocs(...a), buildLetter: (...a: unknown[]) => mockLetter(...a) }));
jest.mock('../../../services/admissionsOps/compliance/complianceStore', () => {
  const actual = jest.requireActual('../../../services/admissionsOps/compliance/complianceStore');
  return { ...actual, namedStaff: () => mockNamed(), saveNamedStaff: (...a: unknown[]) => mockSaveNamed(...a), logRequest: (...a: unknown[]) => mockLog(...a), recordDocument: (...a: unknown[]) => mockRecord(...a), setRequestStatus: jest.fn(async () => true) };
});

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsComplianceRoutes';

/** AO7.3 the Compliance routes through real Express routing (overview and store mocked; the gate is real). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { sub: '11111111-1111-4111-8111-111111111111', role: 'admin', mgmt_role: 'owner', email: 'ali@colaberry.com' };
const NAMED = { sub: '22222222-2222-4222-8222-222222222222', role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'taiwo@colaberry.com' };
const HOLDER = { sub: '33333333-3333-4333-8333-333333333333', role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'other@colaberry.com' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'], email: 'x@colaberry.com' };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const BASE = '/api/admin/admissions-ops/compliance';
const REF = '8b2f7a8e-1c2d-4e5f-9a0b-1c2d3e4f5a6b';
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); mockNamed.mockResolvedValue(['taiwo@colaberry.com']); mockDocs.mockResolvedValue([]); });
afterEach(() => errSpy.mockRestore());

describe('AO7.3 documents open only for named staff', () => {
  it('a section holder not on the named list gets 403 on documents, letters and the list; named staff and the owner get them', async () => {
    for (const path of ['/documents', `/letters/${REF}`, '/staff']) expect({ path, status: (await request(app).get(`${BASE}${path}`).set(as(HOLDER))).status }).toEqual({ path, status: 403 });
    expect((await request(app).post(`${BASE}/documents`).set(as(HOLDER)).send({ enrollment_id: REF, kind: 'other', state: 'missing' })).status).toBe(403);
    expect((await request(app).get(`${BASE}/documents`).set(as(NAMED))).status).toBe(200);
    expect((await request(app).get(`${BASE}/documents`).set(as(OWNER))).status).toBe(200);
    expect(mockDocs).toHaveBeenCalledTimes(2);
    expect(mockRecord).not.toHaveBeenCalled();
  });
  it('the agent is never named staff, even on a named session; without the section it is 403 before the list is read', async () => {
    expect((await request(app).get(`${BASE}/documents`).set(as(NAMED)).set('X-Ops-Actor', 'agent')).status).toBe(403);
    mockNamed.mockClear();
    expect((await request(app).get(`${BASE}/documents`).set(as(NO_SECTION))).status).toBe(403);
    expect(mockNamed).not.toHaveBeenCalled();
  });
  it('the list: owner or admin edits; a section holder or the agent cannot; it is validated', async () => {
    mockSaveNamed.mockResolvedValue(['taiwo@colaberry.com']);
    expect((await request(app).put(`${BASE}/staff`).set(as(OWNER)).send({ emails: ['Taiwo@Colaberry.com'] })).body).toEqual({ emails: ['taiwo@colaberry.com'] });
    expect(mockSaveNamed).toHaveBeenCalledWith(['taiwo@colaberry.com'], OWNER.sub);
    expect((await request(app).put(`${BASE}/staff`).set(as(NAMED)).send({ emails: [] })).status).toBe(403);
    expect((await request(app).put(`${BASE}/staff`).set(as(OWNER)).set('X-Ops-Actor', 'agent').send({ emails: [] })).status).toBe(403);
    expect((await request(app).put(`${BASE}/staff`).set(as(OWNER)).send({ emails: ['not an email'] })).status).toBe(400);
    // An admin who edits the list but is not named may read it first, so a replace is never blind; documents stay closed.
    const ADMIN = { sub: '44444444-4444-4444-8444-444444444444', role: 'admin', mgmt_role: 'admin', email: 'admin@colaberry.com' };
    expect((await request(app).get(`${BASE}/staff`).set(as(ADMIN))).body).toEqual({ emails: ['taiwo@colaberry.com'], may_edit: true });
    expect((await request(app).get(`${BASE}/documents`).set(as(ADMIN))).status).toBe(403);
    expect((await request(app).get(`${BASE}/staff`).set(as(NAMED))).body).toEqual({ emails: ['taiwo@colaberry.com'], may_edit: false });
  });
});

describe('AO7.3 the letter is refused, not blanked', () => {
  it('422 names the missing fields; 422 with no template; 200 when built; 404 no student; 400 malformed', async () => {
    mockLetter.mockResolvedValueOnce({ ok: false, reason: 'missing_fields', missing: ['attended', 'sessions'], template: { doc_key: 'v', version: 1 } })
      .mockResolvedValueOnce({ ok: false, reason: 'no_template', template: null })
      .mockResolvedValueOnce({ ok: true, text: 'Letter', fields: ['student_name'], template: { doc_key: 'v', version: 1 } })
      .mockResolvedValueOnce(null);
    const miss = await request(app).get(`${BASE}/letters/${REF}`).set(as(NAMED));
    expect(miss.status).toBe(422);
    expect(miss.body).toEqual({ error: 'The letter was not built: no record for attended, sessions. Nothing is blanked or typed in.', reason: 'missing_fields', missing: ['attended', 'sessions'] });
    expect((await request(app).get(`${BASE}/letters/${REF}`).set(as(NAMED))).body.reason).toBe('no_template');
    expect((await request(app).get(`${BASE}/letters/${REF}`).set(as(NAMED))).body).toMatchObject({ ok: true, text: 'Letter' });
    expect((await request(app).get(`${BASE}/letters/${REF}`).set(as(NAMED))).status).toBe(404);
    expect((await request(app).get(`${BASE}/letters/not-a-uuid`).set(as(NAMED))).status).toBe(400);
  });
});

describe('AO7.3 the overview and requests', () => {
  const OVERVIEW = { generated_at: '2026-11-29T18:00:00.000Z', today: '2026-11-29', tiles: { requests_open: 0, overdue: 0, due_within_4_days: 0, deadlines_next_14_days: [], documents_missing: 2, documents_students: 1, invoices_unpaid: 0, oldest_unpaid_days: 0 },
    requests: [], invoices: { source: 's', rows: [] }, not_read: [], documents_rule: 'r' };
  it('any section holder sees the overview (document counts only); 500 leaks nothing', async () => {
    mockOverview.mockResolvedValue(OVERVIEW);
    expect((await request(app).get(BASE).set(as(HOLDER))).status).toBe(200);
    mockOverview.mockResolvedValue({ ...OVERVIEW, documents: [{ name: 'leak' }] });
    expect((await request(app).get(BASE).set(as(HOLDER))).status).toBe(500); // the overview contract cannot carry documents
    mockOverview.mockRejectedValue(new Error('db at 10.0.0.1'));
    expect(JSON.stringify((await request(app).get(BASE).set(as(HOLDER))).body)).not.toContain('10.0.0.1');
  });
  it('a person logs a request (validated); the agent cannot', async () => {
    mockLog.mockResolvedValue({ id: 'r-1', created: true });
    const body = { agency: 'TWC', enrollment_id: REF, subject_label: 'Maya Johnson', asked: 'Enrollment verification', received_on: '2026-11-20', due_on: '2026-12-04' };
    expect((await request(app).post(`${BASE}/requests`).set(as(HOLDER)).send(body)).body).toEqual({ id: 'r-1', created: true });
    expect(mockLog).toHaveBeenCalledWith(expect.objectContaining({ agency: 'TWC' }), 'other@colaberry.com');
    expect((await request(app).post(`${BASE}/requests`).set(as(HOLDER)).send({ ...body, due_on: '2026-11-01' })).status).toBe(400);
    expect((await request(app).post(`${BASE}/requests`).set(as(HOLDER)).set('X-Ops-Actor', 'agent').send(body)).status).toBe(403);
    expect((await request(app).post(`${BASE}/requests/${REF}/status`).set(as(HOLDER)).send({ status: 'sent' })).status).toBe(200);
    expect((await request(app).post(`${BASE}/requests/${REF}/status`).set(as(HOLDER)).send({ status: 'deleted' })).status).toBe(400);
  });
});
