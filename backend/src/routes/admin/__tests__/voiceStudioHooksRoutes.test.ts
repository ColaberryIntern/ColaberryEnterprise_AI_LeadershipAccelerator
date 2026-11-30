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

import { buildVoiceStudioHooksRouter } from '../voiceStudioHooksRoutes';

const PID = '55555555-5555-4555-8555-555555555555';
const HID = '66666666-6666-4666-8666-666666666666';
const P = `/api/admin/voice-studio/agents/${PID}`;

function make(o: { enabled?: boolean; hosts?: string | undefined; exists?: boolean } = {}) {
  const store = {
    list: jest.fn(async () => [{ id: HID, endpoint_url: 'https://hooks.example.com/ended', include_transcript: false, status: 'active' }]),
    deliveries: jest.fn(async () => [{ id: 'd1', status: 'dead', attempts: 5, last_error_class: 'UpstreamStatus' }]),
    create: jest.fn(async () => ({ created: true, id: HID, signingSecret: 'b'.repeat(64) })),
    setStatus: jest.fn(async () => true), requeue: jest.fn(async () => true),
  };
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioHooksRouter(() => ({ enabled: () => o.enabled ?? true, allowHosts: () => ('hosts' in o ? o.hosts : 'hooks.example.com'), store: () => store as never, agentExists: async () => o.exists ?? true })));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, store };
}
const as = (r: request.Test, who: 'full' | 'scoped' | 'none') => (who === 'none' ? r : who === 'scoped' ? r.set('x-test-admin', 'a1') : r.set('x-test-admin', 'a1').set('x-test-full', 'yes'));

describe('Voice Studio post-call webhook routes (AB3.3)', () => {
  it('do not exist while the console is off', async () => {
    expect((await as(request(make({ enabled: false }).a).get(`${P}/hooks`), 'full')).body).toEqual({ error: 'fell through' });
  });

  it('any admin sees hooks (no secret) and deliveries, dead letters included', async () => {
    const r = await as(request(make().a).get(`${P}/hooks`), 'scoped');
    expect(r.body).toMatchObject({ hooks: [{ endpoint_url: 'https://hooks.example.com/ended' }], deliveries: [{ status: 'dead' }], allowlistSet: true });
    expect(JSON.stringify(r.body)).not.toContain('secret');
  });

  it('a full admin adds a hook on an allowed host; the secret comes back once, not cached', async () => {
    const { a, store } = make();
    const r = await as(request(a).post(`${P}/hooks`), 'full').send({ endpointUrl: 'https://hooks.example.com/ended', includeTranscript: true });
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.signingSecret).toHaveLength(64);
    expect(store.create).toHaveBeenCalledWith(PID, { endpointUrl: 'https://hooks.example.com/ended', includeTranscript: true }, 'a1');
  });

  it('refuses a host off the allowlist (and every host with no allowlist), http, a scoped admin, and no login', async () => {
    for (const [o, body, status] of [
      [{}, { endpointUrl: 'https://evil.example.net/x' }, 400],
      [{ hosts: undefined }, { endpointUrl: 'https://hooks.example.com/ended' }, 400],
      [{}, { endpointUrl: 'http://hooks.example.com/ended' }, 400],
      [{ exists: false }, { endpointUrl: 'https://hooks.example.com/ended' }, 404],
    ] as const) {
      const { a, store } = make(o);
      expect((await as(request(a).post(`${P}/hooks`), 'full').send(body)).status).toBe(status); // eslint-disable-line no-await-in-loop
      expect(store.create).not.toHaveBeenCalled();
    }
    const { a } = make();
    expect((await as(request(a).post(`${P}/hooks`), 'scoped').send({ endpointUrl: 'https://hooks.example.com/ended' })).status).toBe(403);
    expect((await as(request(a).get(`${P}/hooks`), 'none')).status).toBe(401);
  });

  it('a full admin switches a hook and requeues a dead delivery; an unknown one is 404', async () => {
    const { a, store } = make();
    expect((await as(request(a).post(`${P}/hooks/${HID}`), 'full').send({ status: 'disabled' })).body).toEqual({ status: 'disabled' });
    expect((await as(request(a).post(`${P}/deliveries/${HID}/requeue`), 'full')).body).toEqual({ requeued: true });
    expect(store.requeue).toHaveBeenCalledWith(PID, HID, 'a1');
    store.requeue.mockResolvedValueOnce(false);
    expect((await as(request(a).post(`${P}/deliveries/${HID}/requeue`), 'full')).status).toBe(404);
    expect((await as(request(a).post(`${P}/deliveries/${HID}/requeue`), 'scoped')).status).toBe(403);
  });
});
