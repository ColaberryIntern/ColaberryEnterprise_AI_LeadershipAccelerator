jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockAll = jest.fn();
const mockAdd = jest.fn();
const mockSaveFinding = jest.fn();
jest.mock('../../../services/admissionsOps/knowledge/knowledgeStore', () => {
  const actual = jest.requireActual('../../../services/admissionsOps/knowledge/knowledgeStore');
  return { ...actual, allVersions: (...a: unknown[]) => mockAll(...a), addVersion: (...a: unknown[]) => mockAdd(...a), saveFinding: (...a: unknown[]) => mockSaveFinding(...a),
    listFindings: async () => [], versionsOf: async (k: string) => (k === 'withdrawals' ? [V] : []) };
});

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsKnowledgeRoutes';
import { VersionConflict } from '../../../services/admissionsOps/knowledge/knowledgeStore';

/** AO5.4 the Knowledge routes through real Express routing (the store mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'ali@example.test' };
const LEAD = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['admissions_ops'], email: 'taiwo@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const V = { doc_key: 'withdrawals', kind: 'policy', title: 'Withdrawals', area: 'Payment', version: 2, effective_on: '2026-01-01', status: 'approved', body: 'A withdrawal must be in writing.', channel: null, created_by: 'a' };
const DOC = { kind: 'policy', title: 'Withdrawals', area: 'Payment', effective_on: '2026-12-01', status: 'draft', body: 'b' };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); mockAll.mockResolvedValue([V, { ...V, version: 3, status: 'draft' }]); });
afterEach(() => errSpy.mockRestore());

describe('AO5.4 reading knowledge', () => {
  it('the overview shows the current approved version beside the latest (a newer draft does not replace it)', async () => {
    const r = await request(app).get('/api/admin/admissions-ops/knowledge').set(as(LEAD));
    expect(r.status).toBe(200);
    expect(r.body.documents).toEqual([expect.objectContaining({ doc_key: 'withdrawals', current: { version: 2, effective_on: '2026-01-01' }, latest: { version: 3, status: 'draft', effective_on: '2026-01-01' } })]);
  });
  it('search cites the current version, or says not known; 400 for an empty query; 404 for no such document; 403 without the section', async () => {
    expect((await request(app).get('/api/admin/admissions-ops/knowledge/search').query({ q: 'withdrawal writing' }).set(as(LEAD))).body).toMatchObject({ known: true, matches: [{ version: 2 }] });
    expect((await request(app).get('/api/admin/admissions-ops/knowledge/search').query({ q: 'refund forgiveness' }).set(as(LEAD))).body).toEqual({ known: false, answer: 'not known' });
    expect((await request(app).get('/api/admin/admissions-ops/knowledge/search').query({ q: '' }).set(as(LEAD))).status).toBe(400);
    expect((await request(app).get('/api/admin/admissions-ops/knowledge/nosuch/versions').set(as(LEAD))).status).toBe(404);
    expect((await request(app).get('/api/admin/admissions-ops/knowledge').set(as(NO_SECTION))).status).toBe(403);
  });
});

describe('AO5.4 adding knowledge and findings', () => {
  it('a section holder adds a draft (who comes from the token); approving a version is leadership only', async () => {
    mockAdd.mockResolvedValue({ ...V, version: 1, status: 'draft' });
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set(as(LEAD)).send(DOC)).status).toBe(200);
    expect(mockAdd).toHaveBeenCalledWith(DOC, 'taiwo@example.test');
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set(as(LEAD)).send({ ...DOC, status: 'approved' })).status).toBe(403);
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set(as(LEAD)).send({ ...DOC, status: 'retired' })).status).toBe(403);
    mockAdd.mockResolvedValue({ ...V, version: 1 });
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set(as(OWNER)).send({ ...DOC, status: 'approved' })).status).toBe(200);
  });
  it('the agent cannot add knowledge or save a finding; bad input is a 400; a duplicate title is a 409', async () => {
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set({ ...as(OWNER), 'X-Ops-Actor': 'agent' }).send(DOC)).status).toBe(403);
    expect((await request(app).post('/api/admin/admissions-ops/findings').set({ ...as(OWNER), 'X-Ops-Actor': 'agent' }).send({ enterprise_ref: 'e-1', subject_label: 'R', conclusion: 'c' })).status).toBe(403);
    expect((await request(app).post('/api/admin/admissions-ops/knowledge').set(as(LEAD)).send({ ...DOC, created_by: 'x' })).status).toBe(400);
    mockAdd.mockRejectedValue(new VersionConflict('A document named like this exists (withdrawals); add a new version of it instead.'));
    const r = await request(app).post('/api/admin/admissions-ops/knowledge').set(as(LEAD)).send(DOC);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/add a new version/);
  });
  it('saving a finding twice says it was already kept', async () => {
    mockSaveFinding.mockResolvedValueOnce({ id: 'f-1', created: true }).mockResolvedValueOnce({ id: 'f-1', created: false });
    const body = { enterprise_ref: 'e-1', subject_label: 'Renee', conclusion: 'Contract cancelled', open_questions: ['Charged off?'] };
    expect((await request(app).post('/api/admin/admissions-ops/findings').set(as(LEAD)).send(body)).body).toEqual({ id: 'f-1', created: true });
    expect((await request(app).post('/api/admin/admissions-ops/findings').set(as(LEAD)).send(body)).body).toEqual({ id: 'f-1', created: false });
    expect(mockSaveFinding).toHaveBeenCalledWith(body, 'taiwo@example.test');
  });
});
