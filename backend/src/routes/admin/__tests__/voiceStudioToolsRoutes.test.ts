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

import { buildVoiceStudioToolsRouter } from '../voiceStudioToolsRoutes';

const PID = '55555555-5555-4555-8555-555555555555';
const TID = '66666666-6666-4666-8666-666666666666';
const P = `/api/admin/voice-studio/agents/${PID}/tools`;
const BODY = { name: 'check_order', description: 'Look up an order status by its id.', inputSchema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }, endpointUrl: 'https://hooks.example.com/order' };

function make(o: { enabled?: boolean; hosts?: string; coded?: boolean; agent?: boolean } = {}) {
  const store = {
    list: jest.fn(async () => [{ id: TID, name: 'check_order', mode: 'read_only', status: 'active' }]),
    create: jest.fn(async () => ({ created: true, id: TID, signingSecret: 'f'.repeat(64) })),
    setStatus: jest.fn(async () => true), forVersion: jest.fn(),
  };
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioToolsRouter(() => ({
    enabled: () => o.enabled ?? true, allowHosts: () => ('hosts' in o ? o.hosts : 'hooks.example.com'), store: () => store as never,
    agent: async () => (o.agent === false ? null : { agentKey: 'program-helper', coded: o.coded ?? false }),
  })));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, store };
}
const as = (r: request.Test, who: 'full' | 'scoped' | 'none') => (who === 'none' ? r : who === 'scoped' ? r.set('x-test-admin', 'a1') : r.set('x-test-admin', 'a1').set('x-test-full', 'yes'));

describe('Voice Studio custom tool routes (AB3.1)', () => {
  it('do not exist while the console is off', async () => {
    expect((await as(request(make({ enabled: false }).a).get(P), 'full')).body).toEqual({ error: 'fell through' });
  });

  it('a full admin defines a tool; the signing secret is returned once, not cached; any admin can list (no secret)', async () => {
    const { a, store } = make();
    const r = await as(request(a).post(P), 'full').send(BODY);
    expect(r.status).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.signingSecret).toHaveLength(64);
    expect(store.create).toHaveBeenCalledWith(PID, expect.objectContaining({ name: 'check_order', mode: 'read_only', timeoutMs: 5000 }), 'a1');
    const l = await as(request(a).get(P), 'scoped');
    expect(l.body).toEqual({ tools: [expect.objectContaining({ name: 'check_order' })], allowlistSet: true });
    expect(JSON.stringify(l.body)).not.toContain('secret');
  });

  it('an endpoint host not on the owner allowlist is refused at creation; with no allowlist, every host is', async () => {
    const off = make();
    expect((await as(request(off.a).post(P), 'full').send({ ...BODY, endpointUrl: 'https://evil.example.net/x' })).body.error).toBe('EndpointNotAllowed');
    const none = make({ hosts: undefined });
    expect((await as(request(none.a).post(P), 'full').send(BODY)).body.error).toBe('EndpointNotAllowed');
    for (const x of [off, none]) expect(x.store.create).not.toHaveBeenCalled();
  });

  it('a coded agent (Cory) is refused; an unknown agent is 404; a taken name is 409', async () => {
    expect((await as(request(make({ coded: true }).a).post(P), 'full').send(BODY)).body.error).toBe('CodedAgent');
    expect((await as(request(make({ agent: false }).a).post(P), 'full').send(BODY)).status).toBe(404);
    const taken = make();
    taken.store.create.mockResolvedValueOnce({ created: false } as never);
    expect((await as(request(taken.a).post(P), 'full').send(BODY)).body).toEqual({ error: 'ToolNameTaken' });
  });

  it('scoped staff cannot define or switch a tool; no login is 401; bad bodies are 400', async () => {
    const { a, store } = make();
    expect((await as(request(a).post(P), 'scoped').send(BODY)).status).toBe(403);
    expect((await as(request(a).post(`${P}/${TID}`), 'scoped').send({ status: 'disabled' })).status).toBe(403);
    expect((await as(request(a).get(P), 'none')).status).toBe(401);
    expect((await as(request(a).post(P), 'full').send({ ...BODY, name: 'admissions_knowledge' })).status).toBe(400);
    expect((await as(request(a).post(`${P}/${TID}`), 'full').send({ status: 'deleted' })).status).toBe(400);
    expect(store.create).not.toHaveBeenCalled();
    expect((await as(request(a).post(`${P}/${TID}`), 'full').send({ status: 'disabled' })).body).toEqual({ status: 'disabled' });
    expect(store.setStatus).toHaveBeenCalledWith(PID, TID, 'disabled', 'a1');
  });
});
