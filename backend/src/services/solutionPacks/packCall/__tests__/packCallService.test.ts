jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../../launchSafety', () => ({ isKillSwitchActiveStrict: jest.fn(async () => false) }));
jest.mock('../../../voice/gateway/directEngineProvider', () => ({ productionDirectProvider: jest.fn(() => ({ error: 'not in unit tests' })) }));
jest.mock('../../../voice/gateway/voiceReservation', () => ({ reserveDial: jest.fn(), transitionReservation: jest.fn() }));
jest.mock('../../../voice/gateway/destinationHash', () => ({ hashDestination: (e: string) => `h:${e}` }));

import { livePack } from '../../__tests__/memoryPackWorld';
import type { SolutionPackRow } from '../../packSchema';
import { MAX_WRONG_CODES, type PackCallConfig } from '../packCallConfig';
import { PACK_CALL_VERSION } from '../packCallProfile';
import { placeCall, requestCode } from '../packCallService';
import { AUTH, CALL_ID, callWorld, CONFIG_ON, demoRecord, VOICE_ON, type CallWorld } from './packCallWorld';

/**
 * SP1.10 "Call me now": the code and the call, through the service with in-memory fakes (no network, no database).
 * Numbers are 555-01xx test numbers.
 */
const PACK: SolutionPackRow = { ...livePack(), id: '9ac40000-0000-4000-8000-000000000001', created_at: new Date(1), updated_at: new Date(1) };
const S1 = '11111111-1111-4111-8111-111111111111';
const PHONE = '(214) 555-0123';
const E164 = '+12145550123';

function started(over: Parameters<typeof callWorld>[0] = {}, config?: PackCallConfig): CallWorld {
  const w = callWorld(over, config);
  w.demos.set(S1, demoRecord(S1));
  return w;
}
const code = (w: CallWorld, o: { session?: string; phone?: unknown; consent?: unknown; ip?: string | null } = {}) =>
  requestCode({ pack: PACK, sessionId: o.session ?? S1, phone: o.phone ?? PHONE, consent: o.consent ?? true, ipHash: o.ip === undefined ? 'ip1' : o.ip, correlationId: 'c1' }, w.d);
const call = (w: CallWorld, c: unknown = '123456', session = S1, ip: string | null = 'ip1') =>
  placeCall({ pack: PACK, sessionId: session, code: c, ipHash: ip, correlationId: 'c1' }, w.d);

describe('happy path', () => {
  it('code sent -> verified -> dialed: the profile is pinned with no tools, and the number is cleared', async () => {
    const w = started();
    expect(await code(w)).toEqual({ status: 202, body: { status: 'code_sent', expires_in_minutes: 10 } });
    expect(w.d.verify.start).toHaveBeenCalledWith(E164);
    expect(await call(w)).toEqual({ status: 202, body: { status: 'calling', outcome: 'accepted' } });
    expect(w.d.verify.check).toHaveBeenCalledWith(E164, '123456');
    expect(w.d.authorize).toHaveBeenCalledWith(expect.objectContaining({
      path: 'solution_pack_demo_call', purpose: 'solution_pack_demo_call', idempotencyKey: 'sp-call:row-1', recipientRef: 'solution-pack-call:1', profileId: PACK_CALL_VERSION, testMode: false,
    }), expect.anything());
    const pinned = (w.d.pin as jest.Mock).mock.calls[0];
    expect(pinned[0]).toBe(CALL_ID);
    expect(pinned[1]).toMatchObject({ tools: [], agentKey: 'solution-pack-demo', profile: { versionId: PACK_CALL_VERSION } });
    expect(pinned[1].profile.greeting).toContain('Sample Agency');
    expect(w.d.insertCall).toHaveBeenCalledWith(CALL_ID, 'row-1', '1');
    expect(w.store.rows[0]).toMatchObject({ status: 'dialing', callId: CALL_ID, phone: null });
  });

  it('an unknown dispatch is never redialed: marked for reconciliation, number cleared', async () => {
    const w = started({ dispatch: jest.fn(async () => ({ outcome: 'unknown' })) as never });
    await code(w);
    expect((await call(w)).status).toBe(202);
    expect(w.d.setCallState).toHaveBeenCalledWith(CALL_ID, 'dispatch_unknown', null);
    expect(w.d.dispatch).toHaveBeenCalledTimes(1);
    expect(w.store.rows[0].phone).toBeNull();
  });
});

describe('switches and input', () => {
  it.each([
    ['flag off', { ...CONFIG_ON, enabled: false }],
    ['voice studio off', { ...CONFIG_ON, voice: { ...VOICE_ON, VOICE_STUDIO_ENABLED: false } }],
    ['voice config invalid', { ...CONFIG_ON, voice: { ...VOICE_ON, valid: false } }],
    ['no Verify service', { ...CONFIG_ON, verifyServiceSid: null }],
  ])('%s: 404 NotAvailable for both steps, nothing stored or sent', async (_n, config) => {
    const w = started({}, config as PackCallConfig);
    expect(await code(w)).toEqual({ status: 404, body: { error: 'NotAvailable' } });
    expect(await call(w)).toEqual({ status: 404, body: { error: 'NotAvailable' } });
    expect(w.store.rows).toHaveLength(0);
    expect(w.d.verify.start).not.toHaveBeenCalled();
  });

  it('consent must be literally true: 400 ConsentRequired', async () => {
    for (const consent of [false, 'true', 1, undefined, null]) {
      const w = started();
      expect((await requestCode({ pack: PACK, sessionId: S1, phone: PHONE, consent, ipHash: 'ip1', correlationId: 'c' }, w.d))).toEqual({ status: 400, body: { error: 'ConsentRequired' } });
      expect(w.store.rows).toHaveLength(0);
    }
  });

  it('a number that is not a US number is 400; a code that is not 6 digits is 400', async () => {
    for (const phone of ['555', '', '+44 20 7946 0958', 12, '114 555 0123']) {
      const w = started();
      expect((await code(w, { phone })).status).toBe(400);
      expect(w.d.verify.start).not.toHaveBeenCalled();
    }
    const w = started();
    for (const c of ['12345', '1234567', 'abcdef', 123456, '']) expect((await call(w, c)).status).toBe(400);
  });

  it('the demo must be started for THIS pack: 409 DemoNotStarted', async () => {
    const w = callWorld();
    expect(await code(w)).toEqual({ status: 409, body: { error: 'DemoNotStarted' } });
    expect(await call(w)).toEqual({ status: 409, body: { error: 'DemoNotStarted' } });
    w.demos.set(S1, demoRecord(S1, 'dental'));
    expect((await code(w)).status).toBe(409);
    w.demos.set(S1, { ...demoRecord(S1), settings: { broken: true } });
    expect((await code(w)).status).toBe(409);
  });

  it('a number that said stop on one of our calls is refused before any text is sent', async () => {
    const w = started({ optedOut: async () => true });
    expect(await code(w)).toEqual({ status: 403, body: { error: 'NotNow', reason: 'suppressed' } });
    expect(w.d.verify.start).not.toHaveBeenCalled();
  });
});

describe('Twilio Verify failures', () => {
  it.each([['VerifyUnavailable', 503], ['TimeoutError', 503], ['ConfigMissing', 503], ['VerifyRejected', 502]] as const)(
    'start %s -> %s, the row is failed and its number cleared', async (errorClass, status) => {
      const w = started({ verify: { start: jest.fn(async () => ({ ok: false as const, errorClass })), check: jest.fn() } });
      expect(await code(w)).toEqual({ status, body: { error: errorClass } });
      expect(w.store.rows[0]).toMatchObject({ status: 'failed', phone: null });
    });

  it('a wrong code is 400 with attempts left; the 5th wrong code refuses the row (429) and clears the number', async () => {
    const w = started();
    await code(w);
    for (let i = 1; i < MAX_WRONG_CODES; i += 1) expect(await call(w, '000000')).toEqual({ status: 400, body: { error: 'WrongCode', attempts_left: MAX_WRONG_CODES - i } });
    expect(await call(w, '000000')).toEqual({ status: 429, body: { error: 'TooManyAttempts' } });
    expect(w.store.rows[0]).toMatchObject({ status: 'refused', phone: null });
    expect(await call(w, '123456')).toEqual({ status: 409, body: { error: 'NotVerified' } });
    expect(w.d.authorize).not.toHaveBeenCalled();
  });

  it('Verify unavailable on the check is 503 and costs no attempt', async () => {
    const w = started({ verify: { start: jest.fn(async () => ({ ok: true as const })), check: jest.fn(async () => ({ ok: false as const, errorClass: 'VerifyUnavailable' as const })) } });
    await code(w);
    expect(await call(w)).toEqual({ status: 503, body: { error: 'VerifyUnavailable' } });
    expect(w.store.rows[0]).toMatchObject({ status: 'code_sent', verifyAttempts: 0 });
  });

  it('no code requested (or expired) is 409 NotVerified', async () => {
    expect(await call(started())).toEqual({ status: 409, body: { error: 'NotVerified' } });
  });
});

describe('limits (429)', () => {
  it('codes: 3 an hour per session', async () => {
    const w = started();
    for (let i = 0; i < 3; i += 1) expect((await code(w)).status).toBe(202);
    expect(await code(w)).toEqual({ status: 429, body: { error: 'SessionLimit' } });
    expect(w.store.rows.filter((r) => r.status === 'code_sent')).toHaveLength(1); // a new code replaces the older one
  });

  it('codes: 5 an hour per IP, 3 an hour per number', async () => {
    const w = callWorld();
    const sessions = Array.from({ length: 6 }, (_, i) => `2222222${i}-2222-4222-8222-222222222222`);
    for (const s of sessions) w.demos.set(s, demoRecord(s));
    for (let i = 0; i < 5; i += 1) expect((await code(w, { session: sessions[i], phone: `214 555 01${10 + i}` })).status).toBe(202);
    expect(await code(w, { session: sessions[5], phone: '214 555 0199' })).toEqual({ status: 429, body: { error: 'IpLimit' } });
    const v = callWorld();
    for (const s of sessions) v.demos.set(s, demoRecord(s));
    for (let i = 0; i < 3; i += 1) expect((await code(v, { session: sessions[i], ip: `ip${i}` })).status).toBe(202);
    expect(await code(v, { session: sessions[3], ip: 'ip9' })).toEqual({ status: 429, body: { error: 'NumberLimit' } });
  });

  it('calls: one per session, then a new code is refused too', async () => {
    const w = started();
    await code(w);
    expect((await call(w)).status).toBe(202);
    expect(await code(w)).toEqual({ status: 429, body: { error: 'AlreadyCalled' } });
  });

  it('calls: 2 a day per number, 3 a day per IP, the daily cap; a refused claim closes the row', async () => {
    const sessions = Array.from({ length: 5 }, (_, i) => `3333333${i}-3333-4333-8333-333333333333`);
    const dialAll = async (w: CallWorld, phones: string[], ips: string[]) => {
      const out: number[] = [];
      for (let i = 0; i < phones.length; i += 1) {
        w.demos.set(sessions[i], demoRecord(sessions[i]));
        await code(w, { session: sessions[i], phone: phones[i], ip: `code-ip${i}` });
        out.push((await call(w, '123456', sessions[i], ips[i])).status);
      }
      return out;
    };
    const a = started();
    expect(await dialAll(a, ['214 555 0120', '214 555 0120', '214 555 0120'], ['x1', 'x2', 'x3'])).toEqual([202, 202, 429]);
    expect(a.store.rows[2]).toMatchObject({ status: 'refused', phone: null });
    const b = started();
    expect(await dialAll(b, ['214 555 0130', '214 555 0131', '214 555 0132', '214 555 0133'], ['same', 'same', 'same', 'same'])).toEqual([202, 202, 202, 429]);
    const c = started({}, { ...CONFIG_ON, dailyCap: 2 });
    expect(await dialAll(c, ['214 555 0140', '214 555 0141', '214 555 0142'], ['y1', 'y2', 'y3'])).toEqual([202, 202, 429]);
  });

  it('the gateway caps answer 429 too (destination_cap, tenant_cap)', async () => {
    for (const [reason, error] of [['destination_cap', 'NumberLimit'], ['tenant_cap', 'DailyLimit']]) {
      const w = started({ authorize: jest.fn(async () => ({ outcome: 'blocked', reason })) as never });
      await code(w);
      expect(await call(w)).toEqual({ status: 429, body: { error } });
    }
  });
});

describe('gateway, provider and double clicks', () => {
  it('a gateway refusal is 403 NotNow with the reason; the row is refused, the number cleared, nothing pinned', async () => {
    const w = started({ authorize: jest.fn(async () => ({ outcome: 'blocked', reason: 'suppressed' })) as never });
    await code(w);
    expect(await call(w)).toEqual({ status: 403, body: { error: 'NotNow', reason: 'suppressed' } });
    expect(w.store.rows[0]).toMatchObject({ status: 'refused', phone: null });
    expect(w.d.pin).not.toHaveBeenCalled();
  });

  it('no provider: 503 ProviderUnavailable, the row failed and cleared, the gateway never asked', async () => {
    const w = started({ provider: () => ({ error: 'twilio_credentials_invalid' }) });
    await code(w);
    expect(await call(w)).toEqual({ status: 503, body: { error: 'ProviderUnavailable' } });
    expect(w.store.rows[0]).toMatchObject({ status: 'failed', phone: null });
    expect(w.d.authorize).not.toHaveBeenCalled();
  });

  it('a refused dispatch is 502: call row closed, session unpinned, number cleared; the visitor may try again', async () => {
    const w = started({ dispatch: jest.fn(async () => ({ outcome: 'refused', errorClass: 'TwilioInvalidTo' })) as never });
    await code(w);
    expect(await call(w)).toEqual({ status: 502, body: { error: 'CallFailed' } });
    expect(w.d.setCallState).toHaveBeenCalledWith(CALL_ID, 'failed', 'TwilioInvalidTo');
    expect(w.d.unpin).toHaveBeenCalledWith(CALL_ID);
    expect(w.store.rows[0]).toMatchObject({ status: 'failed', phone: null });
  });

  it('a throw after the claim still closes the row and clears the number, then surfaces', async () => {
    const w = started({ pin: jest.fn(() => { throw Object.assign(new Error('full'), { name: 'SessionStoreFull' }); }) as never });
    await code(w);
    await expect(call(w)).rejects.toThrow('full');
    expect(w.store.rows[0]).toMatchObject({ status: 'failed', phone: null });
    expect(w.d.unpin).toHaveBeenCalledWith(CALL_ID);
  });

  it('two clicks at once: one dispatch; the other is 409 CallInProgress; a later click too', async () => {
    const w = started();
    await code(w);
    const [a, b] = await Promise.all([call(w), call(w)]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    expect([a, b].find((r) => r.status === 409)?.body).toEqual({ error: 'CallInProgress' });
    expect(w.d.dispatch).toHaveBeenCalledTimes(1);
    expect(await call(w)).toEqual({ status: 409, body: { error: 'CallInProgress' } });
  });
});

describe('logs', () => {
  it('no log line ever carries the number or the code, whatever happened', async () => {
    const runs = [started(), started({ dispatch: jest.fn(async () => ({ outcome: 'refused', errorClass: 'X' })) as never }), started({ authorize: jest.fn(async () => ({ outcome: 'blocked', reason: 'suppressed' })) as never })];
    for (const w of runs) {
      await code(w);
      await call(w, '000000');
      await call(w, '123456');
      const text = JSON.stringify(w.logs);
      expect(w.logs.length).toBeGreaterThan(0);
      for (const secret of ['2145550123', '555-0123', '555 0123', '123456', '000000']) expect(text).not.toContain(secret);
    }
    expect(AUTH.dispatch.callId).toBe(CALL_ID);
  });
});
