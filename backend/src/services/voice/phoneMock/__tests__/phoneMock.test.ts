jest.mock('../../../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../../../launchSafety', () => ({ isKillSwitchActiveStrict: jest.fn(async () => false) }));
jest.mock('../../gateway/directEngineProvider', () => ({ productionDirectProvider: jest.fn(() => ({ error: 'not in unit tests' })) }));
jest.mock('../../gateway/voiceReservation', () => ({ reserveDial: jest.fn(), transitionReservation: jest.fn() }));
jest.mock('../../../careerPrep/careerPrepLlm', () => ({ careerPrepChat: jest.fn(async () => null) }));
jest.mock('../phoneMockStore', () => ({
  MOCK_TENANT_ID: '00000000-0000-4000-8000-00000000c9a1', MOCK_PATH: 'career_prep_phone_mock', MOCK_PURPOSE: 'career_prep_phone_mock',
  phoneForRef: jest.fn(async (n: string) => (n === '12' ? '+12145550100' : null)),
  consentGiven: jest.fn(async (n: string) => n === '12'),
  optedOutRecently: jest.fn(async () => false),
  saveTranscript: jest.fn(), saveCoaching: jest.fn(), callEnded: jest.fn(), callState: jest.fn(),
  countRecent: jest.fn(), insertRequest: jest.fn(), markEnded: jest.fn(), markDialing: jest.fn(),
}));
import * as store from '../phoneMockStore';
import { FALLBACK_QUESTIONS, interviewerProfile, MAX_QUESTIONS, MIN_QUESTIONS, pickQuestions } from '../interviewerProfile';
import { mockAvailable, mockGatewayDeps, requestPhoneMock, usE164 } from '../phoneMockService';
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
  it('the greeting says it is an AI and not recorded; the prompt lists the questions and ends with the safety rules', () => {
    const p = interviewerProfile(['Why this role?', 'A hard problem you solved?', 'Questions for us?'], 'Ali');
    expect(disclosesAi(p.greeting)).toBe(true);
    expect(p.greeting).toMatch(/not recorded/);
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
  it('off unless both switches are on and the config is valid', () => {
    expect(mockAvailable(ON)).toBe(true);
    expect(mockAvailable(loadVoiceConfig({ VOICE_STUDIO_ENABLED: 'true' }))).toBe(false);
    expect(mockAvailable(loadVoiceConfig({ VOICE_CAREER_PREP_MOCK_ENABLED: 'true' }))).toBe(false);
    expect(mockGatewayDeps(loadVoiceConfig({}), 'e1').voiceEnabled()).toBe(false);
  });
  it('a request while it is off, or with a bad number, never reaches the database', async () => {
    expect(await requestPhoneMock('e1', { phone: '214 555 0100' }, loadVoiceConfig({}))).toEqual({ status: 404, body: { error: 'NotAvailable' } });
    expect((await requestPhoneMock('e1', { phone: '555' }, ON)).status).toBe(400);
    expect(store.countRecent).not.toHaveBeenCalled();
  });
  it('one call in flight, and two a day, per student', async () => {
    (store.countRecent as jest.Mock).mockResolvedValueOnce({ active: 1, today: 1 }).mockResolvedValueOnce({ active: 0, today: 2 });
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, ON)).body).toEqual({ error: 'MockInProgress' });
    expect((await requestPhoneMock('e1', { phone: '214 555 0100' }, ON)).body).toMatchObject({ error: 'DailyLimit' });
    expect(store.insertRequest).not.toHaveBeenCalled();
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
