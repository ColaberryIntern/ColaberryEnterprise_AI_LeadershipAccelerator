jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockSearch = jest.fn();
jest.mock('../../../services/admissionsOps/students/studentSearch', () => ({ searchStudents: (...a: unknown[]) => mockSearch(...a) }));
const mock360 = jest.fn();
jest.mock('../../../services/admissionsOps/students/student360', () => ({ buildStudent360: (...a: unknown[]) => mock360(...a) }));
const mockList = jest.fn();
const mockSave = jest.fn();
const mockDelete = jest.fn();
jest.mock('../../../services/admissionsOps/students/savedViews', () => ({
  listViews: (...a: unknown[]) => mockList(...a), saveView: (...a: unknown[]) => mockSave(...a), deleteView: (...a: unknown[]) => mockDelete(...a),
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsStudentsRoutes';

/** AO4.1 Students, search and saved views through real Express routing (services mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'taiwo@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const ID = '11111111-1111-4111-8111-111111111111';
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO4.1 routes', () => {
  it('GET /students: the sample list, validated, for a holder of the section; 403 without it', async () => {
    const r = await request(app).get('/api/admin/admissions-ops/students').set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body.sample).toBe(true);
    expect(r.body.rows).toHaveLength(10);
    expect((await request(app).get('/api/admin/admissions-ops/students').set(as(NO_SECTION))).status).toBe(403);
  });

  it('search: 400 for empty and 500-character queries (the service is not called); the text goes on untouched', async () => {
    expect((await request(app).get('/api/admin/admissions-ops/students/search').query({ q: '' }).set(as(OWNER))).status).toBe(400);
    expect((await request(app).get('/api/admin/admissions-ops/students/search').query({ q: 'x'.repeat(500) }).set(as(OWNER))).status).toBe(400);
    expect(mockSearch).not.toHaveBeenCalled();
    mockSearch.mockResolvedValue({ query: "o'brien", by: 'name', hits: [], not_connected: ['tfc'], skipped: [] });
    const r = await request(app).get('/api/admin/admissions-ops/students/search').query({ q: "o'brien" }).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(mockSearch).toHaveBeenCalledWith("o'brien", 'auto');
  });

  it('search failure is a 500 that shows no partial list and leaks nothing', async () => {
    mockSearch.mockRejectedValue(new Error('db down at host 10.0.0.1'));
    const r = await request(app).get('/api/admin/admissions-ops/students/search').query({ q: 'renee' }).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });

  it('saved views belong to the signed-in person; the agent cannot save or delete them', async () => {
    mockList.mockResolvedValue([]);
    await request(app).get('/api/admin/admissions-ops/saved-views').set(as(OWNER));
    expect(mockList).toHaveBeenCalledWith('taiwo@example.test');
    mockSave.mockResolvedValue({ id: ID, name: 'Mine', filters: { priority: 'high' }, updated_at: '2026-12-01T15:00:00.000Z' });
    expect((await request(app).post('/api/admin/admissions-ops/saved-views').set(as(OWNER)).send({ name: 'Mine', filters: { priority: 'high' } })).status).toBe(200);
    expect(mockSave).toHaveBeenCalledWith('taiwo@example.test', 'Mine', { priority: 'high' });
    const agent = { ...as(OWNER), 'X-Ops-Actor': 'agent' };
    expect((await request(app).post('/api/admin/admissions-ops/saved-views').set(agent).send({ name: 'X', filters: {} })).status).toBe(403);
    expect((await request(app).delete(`/api/admin/admissions-ops/saved-views/${ID}`).set(agent)).status).toBe(403);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('a view with unknown filters or no name is refused (400); deleting another person\'s view is 404', async () => {
    expect((await request(app).post('/api/admin/admissions-ops/saved-views').set(as(OWNER)).send({ name: 'X', filters: { sql: 'drop' } })).status).toBe(400);
    expect((await request(app).post('/api/admin/admissions-ops/saved-views').set(as(OWNER)).send({ name: '', filters: {} })).status).toBe(400);
    mockDelete.mockResolvedValue('gone');
    expect((await request(app).delete(`/api/admin/admissions-ops/saved-views/${ID}`).set(as(OWNER))).status).toBe(404);
    mockDelete.mockResolvedValue('deleted');
    expect((await request(app).delete(`/api/admin/admissions-ops/saved-views/${ID}`).set(as(OWNER))).status).toBe(204);
    expect((await request(app).delete('/api/admin/admissions-ops/saved-views/not-a-uuid').set(as(OWNER))).status).toBe(400);
  });
});

describe('AO4.2 GET /students/:ref/360', () => {
  const url = (ref: string) => `/api/admin/admissions-ops/students/${encodeURIComponent(ref)}/360`;
  it('400 for a malformed ref (the service is not called); 403 without the section', async () => {
    for (const ref of ['a b', "x' OR 1=1", 'x'.repeat(65)]) expect((await request(app).get(url(ref)).set(as(OWNER))).status).toBe(400);
    expect(mock360).not.toHaveBeenCalled();
    expect((await request(app).get(url(ID)).set(as(NO_SECTION))).status).toBe(403);
  });
  it('404 for an unknown student; 500 on failure, leaking nothing', async () => {
    mock360.mockResolvedValue(null);
    expect((await request(app).get(url(ID)).set(as(OWNER))).status).toBe(404);
    mock360.mockRejectedValue(new Error('db down at host 10.0.0.1'));
    const r = await request(app).get(url(ID)).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
  it('200 with the real assembler output for a sample student', async () => {
    mock360.mockImplementation(jest.requireActual('../../../services/admissionsOps/students/student360').buildSample360.bind(null, 'sample-renee-okafor', new Date()));
    const r = await request(app).get(url('sample-renee-okafor')).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sample: true, cards: { contract: { source: 'tfc' } } });
    expect(mock360).toHaveBeenCalledWith('sample-renee-okafor');
  });
});
