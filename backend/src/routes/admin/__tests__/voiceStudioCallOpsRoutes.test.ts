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

import { buildVoiceStudioCallOpsRouter } from '../voiceStudioCallOpsRoutes';
import type { CallOpsDeps } from '../../../services/voice/studio/callOps';

const C = '33333333-3333-4333-8333-333333333333';
const SPOKEN = 'Caller: hi, my number is 214 555 0187 and email jo@example.com. Agent: thanks, Jo.';

function make(over: Partial<CallOpsDeps> = {}, enabled = true) {
  const ops: CallOpsDeps = {
    liveCalls: jest.fn(async () => [{ id: C, engine: 'conversation_relay', direction: 'outbound', state: 'session_active', purpose: 'interest', test_mode: false, created_at: 't', answered_at: 't' }]),
    lookup: jest.fn(async () => ({ engine: 'conversation_relay', state: 'session_active', provider_call_id: 'CA' + 'f'.repeat(32) })),
    hangup: jest.fn(async () => undefined),
    transcriptRow: jest.fn(async () => ({ logged: true, transcript: SPOKEN })),
    audit: jest.fn(async () => undefined), log: jest.fn(), ...over,
  };
  const a = express();
  a.use(buildVoiceStudioCallOpsRouter(() => ({ enabled: () => enabled, ops: () => ops })));
  a.use((_req, res) => res.status(404).json({ error: 'fell through' }));
  return { a, ops };
}
const as = (r: request.Test, who: 'full' | 'scoped' | 'none') => (who === 'none' ? r : who === 'scoped' ? r.set('x-test-admin', 'a1') : r.set('x-test-admin', 'a1').set('x-test-full', 'yes'));
const transcript = (a: express.Express, who: 'full' | 'scoped' | 'none' = 'full', id = C) => as(request(a).get(`/api/admin/voice-studio/calls/${id}/transcript`), who);
const hangup = (a: express.Express, who: 'full' | 'scoped' | 'none' = 'full', id = C) => as(request(a).post(`/api/admin/voice-studio/calls/${id}/hangup`), who);

describe('AB2.3 transcript: full admins only, every view audited first, redacted', () => {
  it('shows the transcript with phone numbers and emails removed, after writing the audit row', async () => {
    const order: string[] = [];
    const { a, ops } = make({ audit: jest.fn(async () => { order.push('audit'); }), transcriptRow: jest.fn(async () => { order.push('read'); return { logged: true, transcript: SPOKEN }; }) });
    const r = await transcript(a);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.available).toBe(true);
    expect(r.body.text).not.toMatch(/555|jo@example\.com/);
    expect(r.body.text).toContain('<phone>');
    expect(ops.audit).toHaveBeenCalledWith('a1', 'voice_transcript_viewed', C, { chars: SPOKEN.length });
    expect(order).toEqual(['read', 'audit']); // audited before anything is returned
  });

  it('if the view cannot be logged, nothing is shown (500, no text)', async () => {
    const { a } = make({ audit: jest.fn(async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); }) });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await transcript(a);
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('Agent:');
  });

  it('a test call (no post-call record) or an empty transcript says so, and logs no view', async () => {
    const none = make({ transcriptRow: jest.fn(async () => ({ logged: false, transcript: null })) });
    expect((await transcript(none.a)).body).toEqual({ available: false, reason: 'test_or_unlogged_call' });
    const empty = make({ transcriptRow: jest.fn(async () => ({ logged: true, transcript: '  ' })) });
    expect((await transcript(empty.a)).body).toEqual({ available: false, reason: 'no_transcript_stored' });
    for (const x of [none, empty]) expect(x.ops.audit).not.toHaveBeenCalled();
    expect((await transcript(make({ transcriptRow: jest.fn(async () => null) }).a)).status).toBe(404);
  });

  it('scoped staff 403, no login 401, a bad id 400, all with nothing read', async () => {
    const { a, ops } = make();
    expect((await transcript(a, 'scoped')).status).toBe(403);
    expect((await transcript(a, 'none')).status).toBe(401);
    expect((await transcript(a, 'full', 'x')).status).toBe(400);
    expect(ops.transcriptRow).not.toHaveBeenCalled();
  });
});

describe('AB2.3 live calls and hang-up', () => {
  it('lists live calls on our engines for any admin; nothing exists while the console is off', async () => {
    const { a } = make();
    const r = await as(request(a).get('/api/admin/voice-studio/live-calls'), 'scoped');
    expect(r.status).toBe(200);
    expect(r.body.calls).toHaveLength(1);
    const off = make({}, false);
    expect((await as(request(off.a).get('/api/admin/voice-studio/live-calls'), 'full')).body).toEqual({ error: 'fell through' });
    expect((await hangup(off.a)).body).toEqual({ error: 'fell through' });
  });

  it('a full admin ends a live call through the carrier, and it is audited', async () => {
    const { a, ops } = make();
    expect((await hangup(a)).body).toEqual({ hungUp: true });
    expect(ops.hangup).toHaveBeenCalledWith('CA' + 'f'.repeat(32));
    expect(ops.audit).toHaveBeenCalledWith('a1', 'voice_call_hung_up', C, { state: 'session_active', engine: 'conversation_relay' });
  });

  it.each([
    ['a Synthflow (legacy) call', { engine: 'synthflow_legacy', state: 'session_active', provider_call_id: 'x' }, 'not_our_engine'],
    ['an ended call', { engine: 'openai_realtime', state: 'completed', provider_call_id: 'x' }, 'already_ended'],
    ['a call not dialed yet', { engine: 'conversation_relay', state: 'dispatching', provider_call_id: null }, 'not_dialed_yet'],
  ])('%s is refused (409) without touching the carrier', async (_n, row, reason) => {
    const { a, ops } = make({ lookup: jest.fn(async () => row) });
    expect((await hangup(a)).body).toEqual({ error: 'NotHangable', reason });
    expect(ops.hangup).not.toHaveBeenCalled();
    expect(ops.audit).not.toHaveBeenCalled();
  });

  it('a carrier timeout (the 10 s abort) is classed TimeoutError', async () => {
    const { a } = make({ hangup: jest.fn(async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }) });
    expect((await hangup(a)).body).toEqual({ error: 'TimeoutError' });
  });

  it('a carrier failure is a 502 with its class, logged, not audited as hung up; scoped 403; unknown 404', async () => {
    const { a, ops } = make({ hangup: jest.fn(async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }) });
    expect((await hangup(a)).status).toBe(502);
    expect(ops.audit).not.toHaveBeenCalled();
    expect(ops.log).toHaveBeenCalledWith(expect.objectContaining({ event: 'voice_call_hangup_failed', error_class: 'TimeoutError' }));
    const s = make();
    expect((await hangup(s.a, 'scoped')).status).toBe(403);
    expect(s.ops.hangup).not.toHaveBeenCalled();
    expect((await hangup(make({ lookup: jest.fn(async () => null) }).a)).status).toBe(404);
  });
});
