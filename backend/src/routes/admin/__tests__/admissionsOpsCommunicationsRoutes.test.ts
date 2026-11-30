jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));
const mockInbox = jest.fn();
const mockThread = jest.fn();
const mockCheck = jest.fn();
jest.mock('../../../services/admissionsOps/communications/commsOverview', () => ({ buildInbox: (...a: unknown[]) => mockInbox(...a), buildThread: (...a: unknown[]) => mockThread(...a), checkThreadDraft: (...a: unknown[]) => mockCheck(...a) }));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import router from '../admissionsOpsCommunicationsRoutes';

/** AO7.2 the Communications routes through real Express routing (the overview mocked). */
const verify = jwt.verify as unknown as jest.Mock;
const app = express();
app.use(express.json());
app.use(router);
const OWNER = { role: 'admin', mgmt_role: 'owner', email: 'owner@example.test' };
const NO_SECTION = { role: 'admin', mgmt_role: 'lead_intake', mgmt_extra_sections: ['agents'] };
const as = (who: Record<string, unknown>) => { verify.mockReturnValue(who); return { Authorization: 'Bearer t' }; };
const AT = '2026-11-29T18:00:00.000Z';
const BASE = '/api/admin/admissions-ops/communications';
const INBOX = { generated_at: AT, window_days: 90, filter: 'all', counts: { all: 0, unanswered: 0 }, threads: [], not_read: [{ channel: 'Gmail', needs: 'x' }], rule: 'r' };
const CONSENT = ['email', 'sms', 'voice'].map((channel) => ({ channel, state: 'no_opt_out_on_file', source: null, since: null }));
const THREAD = { ref: 'lead-42', name: 'Renee', profile: null, window_days: 90, messages: [{ at: AT, channel: 'email', direction: 'outbound', source: 'mandrill', subject: null, text: 'Hi', status: 'sent' }],
  before_you_send: { commitments: [], commitments_note: 'n', open: [], consent: CONSENT } };
const CHECK = { recipients: 2, level: 5, bulk_note: '2 recipients', channel: 'email', opted_out: false, consent_note: null, policy: [], clear: true };
let errSpy: jest.SpyInstance;
beforeEach(() => { jest.clearAllMocks(); errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => errSpy.mockRestore());

describe('AO7.2 GET /communications', () => {
  it('200 validated with the filter; 400 an unknown filter; 403 without the section; 500 leaks nothing', async () => {
    mockInbox.mockResolvedValue(INBOX);
    expect((await request(app).get(`${BASE}?filter=sms`).set(as(OWNER))).status).toBe(200);
    expect(mockInbox).toHaveBeenCalledWith('sms', expect.any(Date));
    expect((await request(app).get(`${BASE}?filter=whatsapp`).set(as(OWNER))).status).toBe(400);
    expect((await request(app).get(BASE).set(as(NO_SECTION))).status).toBe(403);
    mockInbox.mockRejectedValue(new Error('db at 10.0.0.1'));
    const r = await request(app).get(BASE).set(as(OWNER));
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('10.0.0.1');
  });
});

describe('AO7.2 GET /communications/threads/:ref', () => {
  it('200 validated; 404 no such person; 400 a malformed ref before anything is read', async () => {
    mockThread.mockResolvedValueOnce(THREAD).mockResolvedValueOnce(null);
    expect((await request(app).get(`${BASE}/threads/lead-42`).set(as(OWNER))).status).toBe(200);
    expect((await request(app).get(`${BASE}/threads/lead-43`).set(as(OWNER))).status).toBe(404);
    expect((await request(app).get(`${BASE}/threads/lead:42`).set(as(OWNER))).status).toBe(400);
    expect(mockThread).toHaveBeenCalledTimes(2);
  });
  it('a thread missing a channel in its consent breaks the contract in development', async () => {
    mockThread.mockResolvedValue({ ...THREAD, before_you_send: { ...THREAD.before_you_send, consent: CONSENT.slice(0, 2) } });
    expect((await request(app).get(`${BASE}/threads/lead-42`).set(as(OWNER))).status).toBe(500);
  });
});

describe('AO7.2 POST /communications/threads/:ref/check', () => {
  it('200 with the level; a malformed body or an extra field is 400; nothing is called for a bad request', async () => {
    mockCheck.mockResolvedValue(CHECK);
    const r = await request(app).post(`${BASE}/threads/lead-42/check`).set(as(OWNER)).send({ body: 'Hi both', recipients: 'a@x.test, b@x.test', channel: 'email' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ level: 5, recipients: 2 });
    expect((await request(app).post(`${BASE}/threads/lead-42/check`).set(as(OWNER)).send({ body: '', recipients: 'a' })).status).toBe(400);
    expect((await request(app).post(`${BASE}/threads/lead-42/check`).set(as(OWNER)).send({ body: 'x', recipients: 'a', send: true })).status).toBe(400);
    expect((await request(app).post(`${BASE}/threads/lead-42/check`).set(as(OWNER)).send({ body: 'x', recipients: 'a', channel: 'whatsapp' })).status).toBe(400);
    expect(mockCheck).toHaveBeenCalledTimes(1);
  });
});
