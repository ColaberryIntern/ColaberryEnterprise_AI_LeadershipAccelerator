jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockList = jest.fn();
jest.mock('../../../services/admissionsOps/approvals/approvalQueue', () => ({ listApprovals: (...a: unknown[]) => mockList(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsApprovalsRoutes';

/** AO5.3 GET /approvals through real Express routing (the queue mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const PATH = '/api/admin/admissions-ops/approvals';
const ITEM = { id: 'ap-1', created_at: '2026-12-02T15:00:00.000Z', level: 3, action: 'student360.draftMessage', kind: 'Draft a message', screen: 'student360', channel: 'email',
  what: 'Draft a message', why: null, draft: 'Hi', records: [], prepared_by_kind: 'agent', prepared_by: 'aura', on_behalf_of: 'taiwo@example.test',
  status: 'open', decided_by: null, decided_at: null, copy_text: null, deep_link: null };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO5.3 GET /approvals', () => {
  it('lists open items by default; other statuses on request; 400 for an unknown one; 403 without the section', async () => {
    mockList.mockResolvedValue([ITEM]);
    const r = await request(app).get(PATH).set(as(OWNER));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'open', items: [ITEM] });
    expect(mockList).toHaveBeenCalledWith('open');
    mockList.mockResolvedValue([]);
    await request(app).get(PATH).query({ status: 'held' }).set(as(OWNER));
    expect(mockList).toHaveBeenLastCalledWith('held');
    expect((await request(app).get(PATH).query({ status: 'sent' }).set(as(OWNER))).status).toBe(400);
    expect((await request(app).get(PATH).query({ status: 'open', extra: '1' }).set(as(OWNER))).status).toBe(400);
    expect((await request(app).get(PATH).set(as(NO_SECTION))).status).toBe(403);
  });
  it('a failure is a 500 that leaks nothing', async () => {
    mockList.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get(PATH).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});
