import express from 'express';
import request from 'supertest';

// Same header stand-ins as voiceStudioConsoleRoutes.test.ts: x-test-admin = any admin, x-test-full = a full admin.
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

import { buildVoiceStudioNumbersRouter } from '../voiceStudioNumbersRoutes';
import type { NumberAdminDeps } from '../../../services/voice/numbers/numberAdmin';

const N = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const SID = 'PN' + 'c'.repeat(32);

function make(enabled = true, over: Partial<NumberAdminDeps> = {}) {
  const admin: NumberAdminDeps = {
    readOwned: jest.fn(async () => ({ sid: SID, e164: '+15555550199', voice: true })), findBySid: jest.fn(async () => null), refTakenByOther: jest.fn(async () => false),
    upsertTestNumber: jest.fn(async () => ({ id: N, created: true })),
    getNumber: jest.fn(async () => ({ id: N, numberRef: 'test-line', testLine: true, status: 'active', brandSlug: null })),
    getAgent: jest.fn(async () => ({ id: P, name: 'Inbound', brandSlug: 'colaberry', direction: 'inbound', tenantOk: true })),
    assign: jest.fn(async () => ({ previous: null })), setInbound: jest.fn(async () => undefined), ...over,
  };
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioNumbersRouter(() => ({ enabled: () => enabled, admin: () => admin })));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, admin };
}
const post = (a: express.Express, path: string, body: object, who: 'full' | 'scoped' | 'none' = 'full') => {
  let r = request(a).post(path);
  if (who !== 'none') r = r.set('x-test-admin', 'a1');
  if (who === 'full') r = r.set('x-test-full', 'yes');
  return r.send(body);
};

describe('Voice Studio numbers admin routes (AB2.2)', () => {
  it('do not exist while the console is off', async () => {
    const { a } = make(false);
    for (const p of ['/api/admin/voice-studio/numbers/register', `/api/admin/voice-studio/numbers/${N}/assign`, `/api/admin/voice-studio/numbers/${N}/inbound`]) {
      expect((await post(a, p, {})).body).toEqual({ error: 'fell through' }); // eslint-disable-line no-await-in-loop
    }
  });

  it('full admins only: no login 401, scoped staff 403, and nothing is called', async () => {
    const { a, admin } = make();
    expect((await post(a, '/api/admin/voice-studio/numbers/register', { sid: SID, ref: 'line-2' }, 'none')).status).toBe(401);
    expect((await post(a, '/api/admin/voice-studio/numbers/register', { sid: SID, ref: 'line-2' }, 'scoped')).status).toBe(403);
    expect((await post(a, `/api/admin/voice-studio/numbers/${N}/assign`, { profileId: P }, 'scoped')).status).toBe(403);
    expect((await post(a, `/api/admin/voice-studio/numbers/${N}/inbound`, { on: false }, 'scoped')).status).toBe(403);
    expect(admin.readOwned).not.toHaveBeenCalled();
    expect(admin.assign).not.toHaveBeenCalled();
    expect(admin.setInbound).not.toHaveBeenCalled();
  });

  it.each([
    ['a typed phone number instead of a SID', '/api/admin/voice-studio/numbers/register', { sid: '+15555550199', ref: 'line-2' }],
    ['an extra field', '/api/admin/voice-studio/numbers/register', { sid: SID, ref: 'line-2', tenant: 'x' }],
    ['a bad number id', '/api/admin/voice-studio/numbers/not-a-uuid/assign', { profileId: P }],
    ['a bad agent id', `/api/admin/voice-studio/numbers/${N}/assign`, { profileId: 'x' }],
    ['inbound without on/off', `/api/admin/voice-studio/numbers/${N}/inbound`, { hours: 'always' }],
  ])('%s is a 400 and nothing is written', async (_n, path, body) => {
    const { a, admin } = make();
    expect((await post(a, path, body)).status).toBe(400);
    expect(admin.upsertTestNumber).not.toHaveBeenCalled();
    expect(admin.assign).not.toHaveBeenCalled();
  });

  it('register returns the last 4 digits only; assign and inbound pass the admin as the actor', async () => {
    const { a, admin } = make();
    const r = await post(a, '/api/admin/voice-studio/numbers/register', { sid: SID, ref: 'line-2' });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain('5555550199');
    expect(r.body.number.last4).toBe('***0199');
    expect((await post(a, `/api/admin/voice-studio/numbers/${N}/assign`, { profileId: P })).status).toBe(200);
    expect(admin.assign).toHaveBeenCalledWith(N, P, 'a1');
    expect((await post(a, `/api/admin/voice-studio/numbers/${N}/inbound`, { on: true })).body).toEqual({ error: 'ConfirmationRequired', phrase: 'ANSWER CALLS TO test-line' });
    expect((await post(a, `/api/admin/voice-studio/numbers/${N}/inbound`, { on: true, confirm: 'ANSWER CALLS TO test-line' })).status).toBe(200);
    expect(admin.setInbound).toHaveBeenCalledWith(N, expect.objectContaining({ enabled: true }), 'a1');
  });

  it('an unexpected failure is a 500 with a stable class and no detail', async () => {
    const { a } = make(true, { assign: jest.fn(async () => { throw Object.assign(new Error('secret detail'), { name: 'SequelizeConnectionError' }); }) });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await post(a, `/api/admin/voice-studio/numbers/${N}/assign`, { profileId: P });
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: 'SequelizeConnectionError' });
  });
});
