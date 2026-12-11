/**
 * EI2 (CC-20261205-sch1): POST /api/board/e-intake/:id/brief-post (📤 Post Brief). Empty body only; the server writes
 * the Brief; one comment on the intake's own Basecamp list; refused when Basecamp is not signed in as Ali; once per Brief.
 */
const mockFindByPk = jest.fn();
const mockFile = jest.fn();
const mockPost = jest.fn();
const mockGetAll = jest.fn();
const mockIdentity = jest.fn();
const mockEnabled = jest.fn();
const claimed = new Set<string>();
jest.mock('../../models/EnterpriseIntake', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: (...a: any[]) => mockFindByPk(...a) } }));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeSync', () => ({ stageOf: () => 'Interviewed' }));
jest.mock('../../services/enterpriseIntake/enterpriseClientFile', () => ({
  ...jest.requireActual('../../services/enterpriseIntake/enterpriseClientFile'),
  clientFileFor: (...a: any[]) => mockFile(...a),
}));
jest.mock('../../services/enterpriseIntake/enterpriseIntakeBasecamp', () => ({ intakeBasecampEnabled: () => mockEnabled() }));
jest.mock('../../services/enterpriseIntake/intakeBcEvents', () => ({
  intakeBcEvents: () => ({
    claim: async (i: string, k: string) => { if (claimed.has(i + k)) return false; claimed.add(i + k); return true; },
    release: async (i: string, k: string) => { claimed.delete(i + k); },
  }),
}));
jest.mock('../../services/ops/basecampClient', () => ({ bcPost: (...a: any[]) => mockPost(...a), bcGetAll: (...a: any[]) => mockGetAll(...a) }));
jest.mock('../../services/ops/basecampToken', () => ({ lastBcIdentityCheck: () => mockIdentity() }));
jest.mock('../../config/env', () => require('../../__tests__/testSupport/configMocks').envModuleMock({ frontendUrl: 'https://enterprise.colaberry.ai', enterpriseIntakeBcProjectId: '49670056' }));

import express from 'express';
import request from 'supertest';
import routes from '../board/boardEIntakeRoutes';

const ID = '11111111-2222-4333-8444-555555555555';
const PATH = '/buckets/49670056/recordings/9001/comments.json';
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const email = req.header('x-board-email');
  if (!email) { res.status(401).json({ error: 'Sign in' }); return; }
  (req as any).board = { email, isApprover: true, govTeam: false, agentDomains: [], sessionId: 's' };
  next();
});
app.use(routes);

const ROW = { id: ID, company: 'Middlesex Glass', bc_todolist_id: '9001' };
const FILE = {
  base: { company: 'Middlesex Glass', fullName: 'Jamie Morse', role: 'Controller', stage: 'Interviewed', process: 'Pilot quoted at $48,000', writeup: [] },
  clientResearch: null, build: { state: 'started', startedAt: null, reason: null, attempts: 1, failures: 0 }, portal: null, emails: [], calls: [],
  timeline: [], urls: { enterprise: `https://enterprise.colaberry.ai/admin/enterprise-clients/${ID}`, basecampList: null, basecampProject: null, website: null },
};
const press = (body: unknown = {}, email: string | null = 'ali@colaberry.com', id = ID) => {
  const r = request(app).post(`/api/board/e-intake/${id}/brief-post`).send(body as object);
  return email ? r.set('x-board-email', email) : r;
};
const timeout = () => Object.assign(new Error('timed out'), { name: 'BcTimeoutError', error_class: 'TimeoutError' });

let warnSpy: jest.SpyInstance;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  claimed.clear();
  delete process.env.E_INTAKE_VIEWERS;
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  mockFindByPk.mockResolvedValue(ROW);
  mockFile.mockResolvedValue(FILE);
  mockEnabled.mockReturnValue(true);
  mockIdentity.mockReturnValue({ outcome: 'match' });
  mockPost.mockResolvedValue({ id: 1 });
  mockGetAll.mockResolvedValue([]);
});

describe('POST /:id/brief-post', () => {
  it('happy path: one comment on the intake\'s own list, server-written, amounts left out', async () => {
    const res = await press();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ posted: true, message: 'The Brief is on the customer\'s Basecamp list.' });
    expect(mockPost).toHaveBeenCalledTimes(1);
    const [path, body] = mockPost.mock.calls[0];
    expect(path).toBe(PATH);
    expect(Object.keys(body)).toEqual(['content']);
    expect(body.content).toContain('Middlesex Glass');
    expect(body.content).not.toContain('48,000');
    expect(body.content).toMatch(/ref \[intake-brief:brief:\d{4}-\d{2}-\d{2}:[0-9a-f]{16}\]/);
    expect(mockGetAll).not.toHaveBeenCalled();
  });
  it('idempotent: pressed twice posts once and says so', async () => {
    await press();
    const res = await press();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ posted: false, message: 'This Brief was just posted. Nothing has changed since.' });
    expect(mockPost).toHaveBeenCalledTimes(1);
  });
  it('a changed Brief posts a second comment', async () => {
    await press();
    mockFile.mockResolvedValue({ ...FILE, base: { ...FILE.base, stage: 'Proposal sent' } });
    expect((await press()).body.posted).toBe(true);
    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(mockPost.mock.calls[1][1].content).toContain('Proposal sent');
  });
  it('the body must be empty: anything sent is 400 and nothing is read or posted', async () => {
    for (const b of [{ html: '<b>x</b>' }, { text: 'hi' }]) {
      const res = await press(b);
      expect(res.status).toBe(400);
      expect(res.body.error_class).toBe('ValidationError');
    }
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
  });
  it('identity mismatch: 502 BasecampIdentityMismatch, nothing posted, nothing claimed', async () => {
    mockIdentity.mockReturnValue({ outcome: 'mismatch' });
    const res = await press();
    expect(res.status).toBe(502);
    expect(res.body.error_class).toBe('BasecampIdentityMismatch');
    expect(mockPost).not.toHaveBeenCalled();
    expect(claimed.size).toBe(0);
  });
  it('no identity check yet (null) still posts', async () => {
    mockIdentity.mockReturnValue(null);
    expect((await press()).status).toBe(200);
    expect(mockPost).toHaveBeenCalledTimes(1);
  });
  it.each([['no list', { ...ROW, bc_todolist_id: null }, true], ['Basecamp off', ROW, false]])('%s: 409 NoTicket, nothing posted', async (_n, row, enabled) => {
    mockFindByPk.mockResolvedValue(row);
    mockEnabled.mockReturnValue(enabled);
    const res = await press();
    expect(res.status).toBe(409);
    expect(res.body.error_class).toBe('NoTicket');
    expect(mockPost).not.toHaveBeenCalled();
  });
  it('a failed post: 502 "nothing was posted", the claim released, and pressing again posts', async () => {
    mockPost.mockRejectedValueOnce(Object.assign(new Error('BC 500 secret-body'), { error_class: 'UpstreamUnavailable' }));
    const res = await press();
    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'Basecamp did not take the Brief. Nothing was posted; press again to retry.', error_class: 'UpstreamUnavailable' });
    expect(JSON.stringify(res.body)).not.toContain('secret-body');
    expect(String(warnSpy.mock.calls.at(-1)?.[0])).toContain('intake_brief_post_failed');
    expect((await press()).body.posted).toBe(true);
    expect(mockPost).toHaveBeenCalledTimes(2);
  });
  it('a timeout that landed: found by its marker on the list, answered as posted, never posted twice', async () => {
    mockPost.mockImplementationOnce(async (_p: string, b: { content: string }) => { mockGetAll.mockResolvedValue([{ content: b.content }]); throw timeout(); });
    const res = await press();
    expect(res.status).toBe(200);
    expect(res.body.posted).toBe(true);
    expect(mockGetAll).toHaveBeenCalledWith(PATH);
    expect((await press()).body.posted).toBe(false);
    expect(mockPost).toHaveBeenCalledTimes(1);
  });
  it('a timeout that did not land: 502 "may have posted"', async () => {
    mockPost.mockRejectedValueOnce(timeout());
    const res = await press();
    expect(res.status).toBe(502);
    expect(res.body.error_class).toBe('TimeoutError');
    expect(res.body.error).toMatch(/may have posted/);
  });
  it('Ali only: an approver 403 and no sign-in 401; nothing posted', async () => {
    expect((await press({}, 'kes@colaberry.com')).status).toBe(403);
    expect((await press({}, null)).status).toBe(401);
    expect(mockPost).not.toHaveBeenCalled();
  });
  it('unknown id 404', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect((await press()).status).toBe(404);
    expect((await press({}, 'ali@colaberry.com', 'nope')).status).toBe(404);
  });
  it('a client-file read failure is a logged 500, nothing posted', async () => {
    mockFile.mockRejectedValue(Object.assign(new Error('db: password=xyz'), { name: 'ConnectionError' }));
    const res = await press();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(String(errSpy.mock.calls[0][0])).toContain('board_e_intake_brief_post_failed');
    expect(mockPost).not.toHaveBeenCalled();
  });
});
