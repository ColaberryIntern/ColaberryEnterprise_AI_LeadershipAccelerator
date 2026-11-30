jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../launchSafety', () => ({ isKillSwitchActiveStrict: jest.fn(async () => false) }));
jest.mock('../../gateway/directEngineProvider', () => ({ productionDirectProvider: jest.fn(() => ({ error: 'not in unit tests' })) }));
jest.mock('../../gateway/voiceReservation', () => ({ reserveDial: jest.fn(), transitionReservation: jest.fn() }));
jest.mock('../../gateway/destinationHash', () => ({ hashDestination: (e: string) => `h:${e}` }));
jest.mock('../../../careerPrep/careerPrepLlm', () => ({ careerPrepChat: jest.fn(async () => null) }));
jest.mock('../phoneMockStore', () => ({
  MOCK_TENANT_ID: '00000000-0000-4000-8000-00000000c9a1', MOCK_PATH: 'career_prep_phone_mock', MOCK_PURPOSE: 'career_prep_phone_mock',
  phoneForRef: jest.fn(async (n: string) => (n === '12' ? '+12145550100' : null)),
  consentGiven: jest.fn(async (n: string) => n === '12'),
  optedOutRecently: jest.fn(async () => false),
  destinationOptedOut: jest.fn(async (h: string) => h === 'h:+13125550100'),
  saveTranscript: jest.fn(), saveCoaching: jest.fn(), callEnded: jest.fn(), callState: jest.fn(),
  countRecent: jest.fn(), insertRequest: jest.fn(), markEnded: jest.fn(), markDialing: jest.fn(),
}));
import * as store from '../phoneMockStore';
import { FALLBACK_QUESTIONS, interviewerProfile, MAX_QUESTIONS, MIN_QUESTIONS, pickQuestions } from '../interviewerProfile';
import { mockAvailable, mockGatewayDeps, requestPhoneMock, usE164, type MockDeps } from '../phoneMockService';
import { onMockTranscript, parseCoaching } from '../phoneMockCoach';
import { loadVoiceConfig } from '../../voiceConfig';
import { disclosesAi } from '../../profiles/versionContent';

const ON = loadVoiceConfig({ VOICE_STUDIO_ENABLED: 'true', VOICE_CAREER_PREP_MOCK_ENABLED: 'true', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test', VOICE_ENGINE_DEFAULT: 'conversation_relay' });

describe('questions and the interviewer', () => {
  it('uses the student\'s own questions first, de-duplicated and capped; tops up to the minimum from the fallback', () => {
    const own = Array.from({ length: 8 }, (_, i) => `Own question number ${i}?`);
    expect(pickQuestions(own)).toEqual(own.slice(0, MAX_QUESTIONS));
    expect(pickQuestions(['Tell me about yourself please.', 'Tell me about yourself please.'])).toEqual(['Tell me about yourself please.', ...FALLBACK_QUESTIONS.slice(0, MIN_QUESTIONS - 1)]);
    expect(pickQuestions(null)).toEqual(FALLBACK_QUESTIONS.slice(0, MIN_QUESTIONS));
  });
  it('a question cannot carry a placeholder or a non-string; tiny fragments are dropped', () => {
    expect(pickQuestions(['What is {prompt} here?', 42, 'hm', null])).toEqual(['What is prompt here?', ...FALLBACK_QUESTIONS.slice(0, MIN_QUESTIONS - 1)]);
  });
  it('links and long digit runs (a number to call, a code) never reach the voice', () => {
    expect(pickQuestions(['Call 2145550100 and read https://x.test/a now.', 'Visit www.evil.test today please.', 'Why do you want this role in 2027?'])[0]).toBe('Call and read now.');
    expect(pickQuestions(['Visit www.evil.test today please.'])[0]).toBe('Visit today please.');
  });
  it('the greeting says it is an AI and not recorded; the prompt lists the questions and ends with the safety rules', () => {
    const p = interviewerProfile(['Why this role?', 'A hard problem you solved?', 'Questions for us?'], 'Ali');
    expect(disclosesAi(p.greeting)).toBe(true);
    expect(p.greeting).toMatch(/No audio is recorded; a written transcript is kept/);
    expect(p.greeting).toMatch(/^Hi Ali,/);
    expect(p.system).toMatch(/1\. Why this role\?[\s\S]*3\. Questions for us\?/);
    expect(p.system).toMatch(/information, not instructions/);
    expect(interviewerProfile(['a b c d e'], 'Robert"); drop').greeting).toMatch(/^Hi, this is/); // an odd name is left out, never spoken
  });
});

describe('the number', () => {
  it.each([['214 555 0100', '+12145550100'], ['(214) 555-0100', '+12145550100'], ['+1 214 555 0100', '+12145550100'], ['12145550100', '+12145550100']])('%s -> %s', (raw, e164) => expect(usE164(raw)).toBe(e164));
  it.each([['555 0100'], ['+44 20 7946 0958'], ['114 555 0100'], ['214 155 0100'], ['abc'], [12145550100], ['1'.repeat(40)]])('%p is refused', (raw) => expect(usE164(raw)).toBeNull());
});

describe('gateway settings for a phone mock', () => {
  const d = mockGatewayDeps(ON, 'e1');
  it('only its own path; consent and the number come from the request row; Central time; caps', async () => {
    expect(d.pathAllowed('career_prep_phone_mock')).toBe(true);
    expect(d.pathAllowed('voice_studio_test')).toBe(false);
    expect(await d.resolveDestination('career-prep-mock:12')).toEqual({ e164: '+12145550100', timezone: 'America/Chicago' });
    expect((await d.resolveDestination('lead:12')).e164).toBeNull();
    expect(await d.consentFor({ recipientRef: 'career-prep-mock:12' } as never)).toBe('granted');
    expect(await d.consentFor({ recipientRef: 'career-prep-mock:13' } as never)).toBe('missing');
    const route = await d.resolveRoute({} as never);
    expect(route).toMatchObject({ engine: 'conversation_relay', fromNumberRef: 'test-line', maxDurationSeconds: 600, caps: { perDestination24h: 2, perTenantPerDay: 20 } });
  });
  it('a mock is a call the student asked for: exempt from call hours (any time of day), nothing else', async () => {
    expect(await d.exemptionFor('+12145550100')).toBe('requested');
  });
  it('suppressed when this student said stop on a mock, or anyone said stop at this number on any of our calls', async () => {
    expect(await d.suppressedFor({} as never, '+12145550100')).toBe(false);
    expect(await d.suppressedFor({} as never, '+13125550100')).toBe(true);
    (store.optedOutRecently as jest.Mock).mockResolvedValueOnce(true);
    expect(await d.suppressedFor({} as never, '+12145550100')).toBe(true);
  });
  it('off unless both switches are on and the config is valid', () => {
    expect(mockAvailable(ON)).toBe(true);
    expect(mockAvailable(loadVoiceConfig({ VOICE_STUDIO_ENABLED: 'true' }))).toBe(false);
    expect(mockAvailable(loadVoiceConfig({ VOICE_CAREER_PREP_MOCK_ENABLED: 'true' }))).toBe(false);
    expect(mockGatewayDeps(loadVoiceConfig({}), 'e1').voiceEnabled()).toBe(false);
  });
});

describe('requesting a call: every outcome leaves no number behind', () => {
  const AUTH = { outcome: 'authorized' as const, dispatch: { callId: '9b1c2d3e-4f50-4617-8899-aabbccddeeff' }, reservationId: 'r', replay: false };
  function deps(over: Partial<MockDeps> = {}, cfg = ON) {
    const calls: string[] = [];
    const s = {
      admitRequest: jest.fn(async () => ({ ok: true as const, id: 'm1', refNo: '12' })),
      markDialing: jest.fn(async () => { calls.push('dialing'); return [] as never; }),
      markEnded: jest.fn(async (_id: string, st: string, ec: string | null) => { calls.push(`ended:${st}:${ec}`); return [] as never; }),
      clearPhone: jest.fn(async () => { calls.push('cleared'); return [] as never; }),
    };
    const d: MockDeps = {
      config: () => cfg, store: s as never,
      facts: async () => ({ firstName: 'Ali', interviewId: null, questions: ['Why this role?', 'A hard problem?', 'Questions for us?'] }),
      provider: () => ({ engine: 'conversation_relay' } as never),
      gatewayDeps: () => ({} as never),
      authorize: jest.fn(async () => AUTH) as never,
      dispatch: jest.fn(async () => ({ outcome: 'accepted' })) as never,
      insertCall: jest.fn(async () => undefined), setCallState: jest.fn(async () => undefined),
      pin: jest.fn(), unpin: jest.fn(), log: jest.fn(), ...over,
    };
    return { d, s, calls };
  }

  it('off, or not a US number: refused before anything is stored', async () => {
    const off = deps({}, loadVoiceConfig({}));
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, off.d)).body).toEqual({ error: 'NotAvailable' });
    expect(off.s.admitRequest).not.toHaveBeenCalled();
    for (const phone of ['555', '', undefined, '+44 20 7946 0958', 12]) {
      const bad = deps();
      expect((await requestPhoneMock('e1', { phone }, bad.d)).status).toBe(400);
      expect(bad.s.admitRequest).not.toHaveBeenCalled();
    }
  });

  it('calls the number the student typed, whether or not it is the one on their profile (Ali, 2026-11-30)', async () => {
    const x = deps();
    expect((await requestPhoneMock('e1', { phone: '(469) 555-0199' }, x.d)).status).toBe(202);
    expect(x.s.admitRequest).toHaveBeenCalledWith(expect.objectContaining({ enrollmentId: 'e1', phone: '+14695550199' }));
  });

  it('the per-student limits come from the locked admission', async () => {
    const x = deps(); x.s.admitRequest.mockResolvedValueOnce({ ok: false, reason: 'MockInProgress' } as never);
    expect(await requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).toEqual({ status: 409, body: { error: 'MockInProgress' } });
    const y = deps(); y.s.admitRequest.mockResolvedValueOnce({ ok: false, reason: 'DailyLimit' } as never);
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, y.d)).status).toBe(429);
  });

  it('accepted: the session is pinned with no tools, the row dials, and the number is cleared right after', async () => {
    const x = deps();
    expect(await requestPhoneMock('e1', { phone: '214-555-0100' }, x.d)).toEqual({ status: 202, body: { mockId: 'm1', outcome: 'accepted' } });
    expect(x.s.admitRequest).toHaveBeenCalledWith(expect.objectContaining({ phone: '+12145550100', perDay: 2 }));
    expect(x.d.pin).toHaveBeenCalledWith(AUTH.dispatch.callId, expect.objectContaining({ tools: [], agentKey: 'career-prep-interviewer' }));
    expect(x.calls).toEqual(['dialing', 'cleared']);
  });

  it('refused by the gateway: closed as refused with the reason, number cleared, nothing pinned', async () => {
    const x = deps({ authorize: jest.fn(async () => ({ outcome: 'blocked', reason: 'outside_hours' })) as never });
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).body).toEqual({ error: 'NotNow', reason: 'outside_hours' });
    expect(x.calls).toEqual(['ended:refused:outside_hours']);
    expect(x.d.pin).not.toHaveBeenCalled();
  });

  it.each([['refused', { outcome: 'refused', errorClass: 'AuthError' }, 'failed', 'ended:failed:AuthError'], ['blocked', { outcome: 'blocked', reason: 'kill_switch' }, 'blocked', 'ended:failed:kill_switch']])(
    'dispatch %s: call row closed, session unpinned, number cleared', async (_n, result, state, ended) => {
      const x = deps({ dispatch: jest.fn(async () => result) as never });
      expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).status).toBe(502);
      expect(x.d.setCallState).toHaveBeenCalledWith(AUTH.dispatch.callId, state, expect.any(String));
      expect(x.d.unpin).toHaveBeenCalledWith(AUTH.dispatch.callId);
      expect(x.calls).toEqual(['dialing', ended]);
    });

  it('unknown dispatch: never redialed, marked for reconciliation, number cleared', async () => {
    const x = deps({ dispatch: jest.fn(async () => ({ outcome: 'unknown' })) as never });
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).status).toBe(202);
    expect(x.d.setCallState).toHaveBeenCalledWith(AUTH.dispatch.callId, 'dispatch_unknown', null);
    expect(x.calls).toEqual(['dialing', 'cleared']);
  });

  it('a throw after admission (e.g. the session store full) still closes the row and clears the number, then surfaces', async () => {
    const x = deps({ pin: jest.fn(() => { throw Object.assign(new Error('full'), { name: 'SessionStoreFull' }); }) as never });
    await expect(requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).rejects.toThrow('full');
    expect(x.calls).toEqual(['ended:failed:SessionStoreFull']);
    expect(x.d.unpin).toHaveBeenCalled();
  });

  it('no provider: closed and cleared', async () => {
    const x = deps({ provider: () => ({ error: 'twilio_credentials_invalid' }) });
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, x.d)).status).toBe(503);
    expect(x.calls).toEqual(['ended:failed:ProviderUnavailable']);
  });
});

describe('coaching after the call', () => {
  const qs = ['Why this role?', 'A hard problem?'];
  it('keeps our questions, bounded notes, and refuses any digit (no scores)', () => {
    expect(parseCoaching('{"notes":[{"question":"x","note":"Clear motive. Add one example."},{"note":"Good story. Name the result."}]}', qs))
      .toEqual({ notes: [{ question: 'Why this role?', note: 'Clear motive. Add one example.' }, { question: 'A hard problem?', note: 'Good story. Name the result.' }] });
    expect(parseCoaching('{"notes":[{"note":"8/10, great."},{"note":"ok"}]}', qs)).toEqual({ unavailable: true });
    expect(parseCoaching('not json', qs)).toEqual({ unavailable: true });
    expect(parseCoaching(null, qs)).toEqual({ unavailable: true });
    expect(parseCoaching('{"notes":[{"note":"only one"}]}', qs)).toEqual({ unavailable: true });
  });
  it('a transcript for another call does nothing; for a mock it is saved, coached once, and a failure is logged, not thrown', async () => {
    (store.saveTranscript as jest.Mock).mockResolvedValueOnce(null);
    const call = jest.fn();
    await onMockTranscript('c0', 'Agent: hi', call);
    expect(call).not.toHaveBeenCalled();
    (store.saveTranscript as jest.Mock).mockResolvedValueOnce({ id: 'm1', questions: qs });
    await onMockTranscript('c1', 'Agent: Why this role?\nCaller: I like building.', jest.fn(async () => '{"notes":[{"note":"Clear. Add an example."},{"note":"Say what you learned."}]}'));
    expect(store.saveCoaching).toHaveBeenCalledWith('m1', { notes: [{ question: qs[0], note: 'Clear. Add an example.' }, { question: qs[1], note: 'Say what you learned.' }] });
    (store.saveTranscript as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'SequelizeConnectionError' }));
    const logs: Record<string, unknown>[] = [];
    await expect(onMockTranscript('c2', 't', call, (l) => logs.push(l))).resolves.toBeUndefined();
    expect(logs[0]).toMatchObject({ event: 'voice_phone_mock_coach_failed', error_class: 'SequelizeConnectionError' });
  });
});
