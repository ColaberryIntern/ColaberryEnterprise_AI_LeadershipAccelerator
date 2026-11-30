import express from 'express';
import request from 'supertest';

jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (req: { headers: Record<string, string>; admin?: unknown }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers['x-test-admin']) { res.status(401).json({ error: 'Unauthorized' }); return; }
    req.admin = { sub: req.headers['x-test-admin'], role: 'admin' };
    next();
  },
  requireFullAdmin: (req: { headers: Record<string, string> }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (req.headers['x-test-full'] !== 'yes') { res.status(403).json({ error: 'Forbidden' }); return; }
    next();
  },
}));

const mockStart = jest.fn();
const mockCancel = jest.fn();
jest.mock('../../../services/voice/testlab/browserCallService', () => ({
  startBrowserTest: (...a: unknown[]) => mockStart(...a),
  cancelBrowserTest: (...a: unknown[]) => mockCancel(...a),
}));

import { buildVoiceStudioBrowserCallRouter } from '../voiceStudioBrowserCallRoutes';

const P = '/api/admin/voice-studio/browser-tests';
const CALL = '00000000-0000-4000-8000-000000000001';
function make(enabled = true) {
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioBrowserCallRouter(() => ({}) as never, () => enabled));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return a;
}
const as = (r: request.Test, who: 'full' | 'scoped' | 'none') => (who === 'none' ? r : who === 'scoped' ? r.set('x-test-admin', 'a1') : r.set('x-test-admin', 'a1').set('x-test-full', 'yes'));

beforeEach(() => { mockStart.mockReset(); mockCancel.mockReset(); });

describe('Voice Studio browser test routes (AB3.4)', () => {
  it('do not exist while test calls are off or no TwiML App is configured', async () => {
    expect((await as(request(make(false)).post(P), 'full').send({})).body).toEqual({ error: 'fell through' });
  });

  it('a full admin starts one; the token response is never cached; the admin id (not email) is the operator', async () => {
    mockStart.mockResolvedValue({ status: 201, body: { callId: CALL, token: 'a.b.c', ref: 'r' } });
    const r = await as(request(make()).post(P), 'full').send({ runId: 'run-123', engine: 'conversation_relay', versionId: CALL, confirm: true });
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(mockStart).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-123' }), 'a1', expect.anything());
  });

  it('scoped staff cannot start or cancel (403); no login is 401; nothing runs', async () => {
    const a = make();
    expect((await as(request(a).post(P), 'scoped').send({})).status).toBe(403);
    expect((await as(request(a).post(`${P}/${CALL}/cancel`), 'scoped')).status).toBe(403);
    expect((await as(request(a).post(P), 'none').send({})).status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled();
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('cancel takes only a call id; a service failure is a 500 with an error class, not a stack', async () => {
    const a = make();
    expect((await as(request(a).post(`${P}/not-a-uuid/cancel`), 'full')).status).toBe(400);
    mockCancel.mockResolvedValue({ status: 200, body: { canceled: true } });
    expect((await as(request(a).post(`${P}/${CALL}/cancel`), 'full')).body).toEqual({ canceled: true });
    mockStart.mockRejectedValue(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' }));
    const r = await as(request(a).post(P), 'full').send({});
    expect([r.status, r.body]).toEqual([500, { error: 'TestLabError' }]);
  });
});
