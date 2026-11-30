import { startBrowserTest, cancelBrowserTest, type BrowserCallDeps } from '../browserCallService';
import type { StoredVersion } from '../versionSession';
import { loadVoiceConfig } from '../../voiceConfig';
import { verifyToken } from '../../twilio/correlationToken';
import type { RegisteredTool } from '../../engines/toolBroker';

// AB3.4: a browser test call follows every Test Lab rule; nothing is dialed and the test number is never read.
const APP = 'AP' + 'c'.repeat(32);
const BASE_ENV = { VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550142', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test', VOICE_BROWSER_CALL_APP_SID: APP };
const ON = loadVoiceConfig(BASE_ENV);
const VID = '3a333333-3333-4333-8333-333333333333';
const CALL = '00000000-0000-4000-8000-000000000001';
const content = (over: object = {}) => ({
  prompt: 'You are the Admissions follow-up agent.', first_message: 'Thanks for your interest in Colaberry.', disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.",
  kb_refs: [], tool_permissions: ['next_open_strategy_slots'], engine: 'conversation_relay', engine_config: {}, voice_id: null,
  language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600, ...over,
});
const version = (over: Partial<StoredVersion> = {}, c: object = {}): StoredVersion => ({ id: VID, status: 'draft', agentKey: 'program-helper', brandSlug: 'colaberry', content: content(c), ...over });
const tool = (name: string) => ({ def: { name, description: '', input_schema: { type: 'object' } }, readOnly: true, schema: {}, run: async () => '' }) as unknown as RegisteredTool;
const BODY = { runId: 'browser-run-1', engine: 'conversation_relay', versionId: VID, confirm: true };

function deps(over: Partial<BrowserCallDeps> = {}) {
  const pinned = new Map<string, unknown>();
  const logs: Record<string, unknown>[] = [];
  const d: BrowserCallDeps = {
    config: () => ON, ci: () => false, withLock: (fn) => fn(), countAttempts: async () => 0, countInFlight: async () => 0,
    loadVersion: jest.fn(async () => version()), registeredTools: () => [tool('next_open_strategy_slots')],
    pin: jest.fn((id: string, s: unknown) => { pinned.set(id, s); }) as never, unpin: jest.fn((id: string) => { pinned.delete(id); }) as never,
    killSwitch: async () => false,
    credentials: () => ({ accountSid: 'AC' + 'a'.repeat(32), apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'secret-for-tests-0123456789' }), // gitleaks:allow (fake test value)
    insertBrowserCall: jest.fn(async () => undefined), cancelIfWaiting: jest.fn(async () => true), countBrowserTests24h: async () => 0,
    newCallId: () => CALL, now: () => Date.now(), log: (l) => logs.push(l),
    ...over,
  };
  return { d, pinned, logs };
}

describe('startBrowserTest (AB3.4)', () => {
  it('pins the chosen version, records a test row, and returns a token and a single-use answer reference; no number appears', async () => {
    const { d, pinned } = deps();
    const r = await startBrowserTest(BODY, 'admin-1', d);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ callId: CALL, attempt: 1, maxSeconds: ON.VOICE_TEST_MAX_DURATION_SECONDS });
    expect(d.insertBrowserCall).toHaveBeenCalledWith({ callId: CALL, engine: 'conversation_relay', idempotencyKey: 'testlab:browser-run-1:1', profileVersionId: VID });
    expect((pinned.get(CALL) as { profile: { versionId: string } }).profile.versionId).toBe(VID);
    const ref = verifyToken(r.body.ref, 'twiml');
    expect(ref.ok && ref.claims.callId).toBe(CALL);
    expect(String(r.body.token).split('.')).toHaveLength(3);
    expect(JSON.stringify(r.body)).not.toContain('secret-for-tests');
    expect(JSON.stringify(r.body)).not.toContain('5555550142');
  });

  it('the time limit is the version limit capped by the test limit', async () => {
    const short = deps({ loadVersion: jest.fn(async () => version({}, { max_call_seconds: 60 })) });
    expect((await startBrowserTest(BODY, 'a', short.d)).body.maxSeconds).toBe(60);
  });

  it.each<[string, Partial<BrowserCallDeps>, number, string]>([
    ['in CI', { ci: () => true }, 403, 'ci_environment'],
    ['with test calls off', { config: () => loadVoiceConfig({ ...BASE_ENV, VOICE_TEST_ENABLED: 'false' }) }, 403, 'test_mode_disabled'],
    ['with no TwiML App configured', { config: () => loadVoiceConfig({ ...BASE_ENV, VOICE_BROWSER_CALL_APP_SID: '' }) }, 403, 'browser_calls_not_configured'],
    ['with no Twilio API key', { credentials: () => null }, 403, 'browser_calls_not_configured'],
    ['after the run used its 3 attempts', { countAttempts: async () => 3 }, 429, 'attempts_exhausted'],
    ['while another test is in flight', { countInFlight: async () => 1 }, 409, 'another_test_in_flight'],
    ['with the kill switch on', { killSwitch: async () => true }, 403, 'kill_switch'],
    ['after 3 browser tests in 24 hours (the cap a phone test gets from the gateway)', { countBrowserTests24h: async () => 3 }, 429, 'daily_test_cap'],
    ['for a retired version', { loadVersion: jest.fn(async () => version({ status: 'retired' })) }, 409, 'version_retired'],
    ['for an unknown version', { loadVersion: jest.fn(async () => null) }, 404, 'version_not_found'],
  ])('is refused %s, and nothing is recorded or pinned', async (_n, over, status, reason) => {
    const { d, pinned } = deps(over);
    const r = await startBrowserTest(BODY, 'admin-1', d);
    expect([r.status, r.body.reason]).toEqual([status, reason]);
    expect(d.insertBrowserCall).not.toHaveBeenCalled();
    expect(pinned.size).toBe(0);
  });

  it('refuses a body with a phone number, an extra field or no confirmation (400)', async () => {
    const { d } = deps();
    for (const bad of [{ ...BODY, to: '+15555550142' }, { ...BODY, confirm: false }, { ...BODY, versionId: 'x' }, { runId: 'r' }]) {
      expect((await startBrowserTest(bad, 'a', d)).status).toBe(400);
    }
    expect(d.insertBrowserCall).not.toHaveBeenCalled();
  });

  it('a second start while one is starting is a 409, not a crash', async () => {
    const { d } = deps({ withLock: async () => { throw Object.assign(new Error('busy'), { name: 'TestLockBusy' }); } });
    expect((await startBrowserTest(BODY, 'a', d)).body).toEqual({ error: 'TestRefused', reason: 'test_starting' });
  });

  it('a full session store closes the row it just wrote, so it never blocks the next test', async () => {
    const { d } = deps({ pin: jest.fn(() => { throw Object.assign(new Error('full'), { name: 'SessionStoreFull' }); }) as never });
    const r = await startBrowserTest(BODY, 'a', d);
    expect([r.status, r.body.reason]).toEqual([503, 'session_store_full']);
    expect(d.cancelIfWaiting).toHaveBeenCalledWith(CALL);
  });
});

describe('cancelBrowserTest (AB3.4)', () => {
  it('closes a row whose browser never connected and releases its pinned version; a connected call is left alone', async () => {
    const { d } = deps();
    expect((await cancelBrowserTest(CALL, 'a', d)).body).toEqual({ canceled: true });
    expect(d.unpin).toHaveBeenCalledWith(CALL);
    const connected = deps({ cancelIfWaiting: jest.fn(async () => false) });
    expect((await cancelBrowserTest(CALL, 'a', connected.d)).body).toEqual({ canceled: false });
    expect(connected.d.unpin).not.toHaveBeenCalled();
  });
});
