import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

/**
 * Stop guard R2 (plan X5, trace 2.10): the person-driven restore routes.
 * Auth (requireAdmin + requireFullAdmin on BOTH), Zod validation before any read, the 400 while
 * the switch is on or unreadable, and the per_hour bounds (D4). The service's database work is
 * mocked; its Zod schemas and its refusal class are the real ones.
 */
const mockPreview = jest.fn();
const mockRestore = jest.fn();
jest.mock('../../../services/killSwitchRestore', () => {
  const actual = jest.requireActual('../../../services/killSwitchRestore');
  return {
    ...actual,
    previewRestore: (...a: unknown[]) => mockPreview(...a),
    restoreCampaigns: (...a: unknown[]) => mockRestore(...a),
  };
});
const mockStrict = jest.fn();
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActiveStrict: () => mockStrict(),
}));

import routes from '../killSwitchRestoreRoutes';
import { env } from '../../../config/env';
import { RestoreRefusedError } from '../../../services/killSwitchRestore';

const token = (payload: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'u1', ...payload }, env.jwtSecret, { expiresIn: '5m' })}`;
const ADMIN = token({ email: 'ops@example.com', role: 'admin' });
const SCOPED = token({ email: 'mentor@example.com', role: 'admin', mgmt_role: 'mentor' });
const NOT_ADMIN = token({ email: 'x@example.com', role: 'student' });
const AID = '6f1c2b0e-3d6a-4f43-9a52-0c7d6b8e1a11';
const CID = '0a7e3a2c-5b0d-4f86-8d7e-6e2a9a1d3c44';

let app: Express;
beforeAll(() => {
  app = express();
  app.use(express.json());
  app.use(routes);
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockPreview.mockResolvedValue({ activation_id: AID, campaigns: [] });
  mockRestore.mockResolvedValue({ activation_id: AID, results: [] });
});
afterEach(() => jest.restoreAllMocks());

const PREVIEW = '/api/admin/system/kill-switch/restore-preview';
const RESTORE = '/api/admin/system/kill-switch/restore';
const body = (over: Record<string, unknown> = {}) => ({ activation_id: AID, campaign_ids: [CID], ...over });

describe('auth: both routes are full-admin only', () => {
  it.each([
    ['get', PREVIEW, undefined, 401], ['post', RESTORE, undefined, 401],
    ['get', PREVIEW, NOT_ADMIN, 403], ['post', RESTORE, NOT_ADMIN, 403],
    ['get', PREVIEW, SCOPED, 403], ['post', RESTORE, SCOPED, 403],
  ] as Array<['get' | 'post', string, string | undefined, number]>)('%s %s (%#) -> %s', async (verb, path, auth, status) => {
    const req = verb === 'get' ? request(app).get(path).query({ activation_id: AID }) : request(app).post(path).send(body());
    const res = auth ? await req.set('Authorization', auth) : await req;
    expect(res.status).toBe(status);
    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockRestore).not.toHaveBeenCalled();
  });
});

describe('validation: malformed input is a 400 before any work', () => {
  it.each([
    ['no activation id', { activation_id: undefined }],
    ['activation id not a uuid', { activation_id: 'abc' }],
    ['campaign id not a uuid', { campaign_ids: ['1; DROP TABLE campaigns'] }],
    ['empty list and no include_no_campaign', { campaign_ids: [] }],
    ['per_hour 0', { per_hour: 0 }],
    ['per_hour 121', { per_hour: 121 }],
    ['per_hour not an integer', { per_hour: 2.5 }],
    ['unknown key', { force: true }],
  ])('%s', async (_n, over) => {
    const res = await request(app).post(RESTORE).set('Authorization', ADMIN).send(body(over));
    expect(res.status).toBe(400);
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('accepts per_hour 1 and 120, and include_no_campaign alone', async () => {
    for (const b of [body({ per_hour: 1 }), body({ per_hour: 120 }), body({ campaign_ids: [], include_no_campaign: true })]) {
      expect((await request(app).post(RESTORE).set('Authorization', ADMIN).send(b)).status).toBe(200);
    }
    expect(mockRestore.mock.calls[0][1]).toBe('ops@example.com');
  });

  it('preview: activation id and per_hour validated', async () => {
    expect((await request(app).get(PREVIEW).set('Authorization', ADMIN).query({ activation_id: 'x' })).status).toBe(400);
    expect((await request(app).get(PREVIEW).set('Authorization', ADMIN).query({ activation_id: AID, per_hour: '500' })).status).toBe(400);
    const ok = await request(app).get(PREVIEW).set('Authorization', ADMIN).query({ activation_id: AID, per_hour: '60' });
    expect(ok.status).toBe(200);
    expect(mockPreview).toHaveBeenCalledWith(AID, 60);
  });
});

describe('refusals', () => {
  it('a refusal from the service keeps its status (400 while the switch is on, 404 unknown activation)', async () => {
    mockRestore.mockRejectedValueOnce(new RestoreRefusedError(400, 'The kill switch is on.'));
    const on = await request(app).post(RESTORE).set('Authorization', ADMIN).send(body());
    expect([on.status, on.body.error]).toEqual([400, 'The kill switch is on.']);
    mockPreview.mockRejectedValueOnce(new RestoreRefusedError(404, 'No snapshot'));
    expect((await request(app).get(PREVIEW).set('Authorization', ADMIN).query({ activation_id: AID })).status).toBe(404);
  });

  it('an unexpected error is a 500 with its class only, never its message', async () => {
    mockRestore.mockRejectedValueOnce(new Error('secret row contents'));
    const res = await request(app).post(RESTORE).set('Authorization', ADMIN).send(body());
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});
