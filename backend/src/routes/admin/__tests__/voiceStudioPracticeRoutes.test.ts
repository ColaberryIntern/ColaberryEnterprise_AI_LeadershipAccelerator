import express from 'express';
import request from 'supertest';

// Same header stand-ins as voiceStudioKnowledgeRoutes.test.ts: x-test-admin = any admin, x-test-full = a full admin.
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

import { buildVoiceStudioPracticeRouter, RATE_LIMIT, RATE_WINDOW_MS } from '../voiceStudioPracticeRoutes';
import type { PracticeDeps } from '../../../services/voice/practice/practiceService';

const ID = '66666666-6666-4666-8666-666666666666';
const P = `/api/admin/voice-studio/agents/${ID}/practice`;
const SPEC = { profile: { versionId: 'v2', greeting: 'Hi, I am an AI assistant.', system: 'S', language: 'en-US' }, tools: [], agentKey: 'demo-auto-shop-front-desk', held: [] };

function make(opts: { enabled?: boolean; clock?: { t: number } } = {}) {
  const llm = { streamTurn: jest.fn(async () => ({ ok: true as const, stopReason: 'end_turn', text: 'We do oil changes most days.', toolCalls: [], assistantContent: [] })) };
  const deps: PracticeDeps = {
    loadAgent: jest.fn(async () => ({ id: 'v2', status: 'published', agentKey: 'demo-auto-shop-front-desk', brandSlug: 'colaberry', content: {}, name: 'Demo', version: 2 })),
    session: jest.fn(async () => ({ ok: true as const, engine: 'conversation_relay' as const, spec: SPEC })),
    llm: () => llm, extract: jest.fn(async () => null), now: () => new Date('2026-12-31T16:00:00Z'),
  };
  const clock = opts.clock ?? { t: 0 };
  const a = express();
  a.use(express.json());
  a.use(buildVoiceStudioPracticeRouter(() => deps, () => opts.enabled ?? true, () => clock.t));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, deps, llm, clock };
}
const full = (r: request.Test) => r.set('x-test-admin', 'a1').set('x-test-full', 'yes');
const caller = (text: string) => ({ role: 'caller', text });

describe('Voice Studio practice chat routes', () => {
  it('do not exist while the console is off', async () => {
    expect((await full(request(make({ enabled: false }).a).post(P)).send({ lines: [] })).body).toEqual({ error: 'fell through' });
  });

  it('a full admin gets the greeting, then the agent\'s answer, never cached', async () => {
    const { a } = make();
    const first = await full(request(a).post(P)).send({ lines: [] });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, reply: 'Hi, I am an AI assistant.', agent: 'Demo', version: 2 });
    expect(first.headers['cache-control']).toBe('no-store');
    const next = await full(request(a).post(P)).send({ lines: [caller('How much is an oil change?')] });
    expect(next.body).toMatchObject({ ok: true, reply: 'We do oil changes most days.' });
  });

  it('every turn is a paid model call: a scoped admin is 403, no login 401, and nothing runs', async () => {
    const { a, llm } = make();
    expect((await request(a).post(P).set('x-test-admin', 'a1').send({ lines: [caller('hi')] })).status).toBe(403);
    expect((await request(a).post(P).send({ lines: [caller('hi')] })).status).toBe(401);
    expect(llm.streamTurn).not.toHaveBeenCalled();
  });

  it('refuses a bad conversation: not a uuid, the agent spoke last, an empty or oversized line, too many turns', async () => {
    const { a, llm } = make();
    expect((await full(request(a).post('/api/admin/voice-studio/agents/nope/practice')).send({ lines: [] })).status).toBe(400);
    expect((await full(request(a).post(P)).send({ lines: [caller('hi'), { role: 'agent', text: 'Hello.' }] })).status).toBe(400);
    expect((await full(request(a).post(P)).send({ lines: [caller('   ')] })).status).toBe(400);
    expect((await full(request(a).post(P)).send({ lines: [caller('x'.repeat(1001))] })).status).toBe(400);
    expect((await full(request(a).post(P)).send({ lines: Array.from({ length: 31 }, () => caller('hi')) })).status).toBe(400);
    expect((await full(request(a).post(P)).send({ lines: [caller('hi')], extra: 1 })).status).toBe(400);
    expect(llm.streamTurn).not.toHaveBeenCalled();
  });

  it('limits each admin to RATE_LIMIT requests per window, then lets them back in', async () => {
    const { a, clock } = make();
    for (let i = 0; i < RATE_LIMIT; i += 1) expect((await full(request(a).post(P)).send({ lines: [] })).status).toBe(200);
    expect((await full(request(a).post(P)).send({ lines: [] })).status).toBe(429);
    clock.t += RATE_WINDOW_MS;
    expect((await full(request(a).post(P)).send({ lines: [] })).status).toBe(200);
  });

  it('finish returns the email it would send, marked not sent; the agent may speak last', async () => {
    const { a } = make();
    const r = await full(request(a).post(`${P}/finish`)).send({ lines: [caller('I am Ali'), { role: 'agent', text: 'Thanks, Ali.' }] });
    expect(r.status).toBe(200);
    expect(r.body.sent).toBe(false);
    expect(r.body.email.subject).toBe('New job request: vehicle not captured (demo line)');
  });

  it('a service failure is a 500 with its class, not a crash', async () => {
    const { a, deps } = make();
    (deps.loadAgent as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'ConnectionError' }));
    const r = await full(request(a).post(P)).send({ lines: [] });
    expect(r.status).toBe(500);
    expect(r.body.error).toBe('ConnectionError');
  });
});
