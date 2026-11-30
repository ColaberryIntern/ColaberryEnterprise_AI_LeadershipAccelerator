import { startLiveTest, type TestLabDeps } from '../testLabService';
import { versionSession, TEST_SHELL_PROMPT, type StoredVersion } from '../versionSession';
import { loadVoiceConfig } from '../../voiceConfig';
import { SAFETY_SUFFIX } from '../../profiles/versionContent';
import type { RegisteredTool } from '../../engines/toolBroker';
import type { VoiceProvider } from '../../contracts/providers';

// AB1.3 "Call me with this draft": a Test Lab call speaks the chosen agent version, under every Test Lab rule.
const ON = loadVoiceConfig({ VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550142', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test' });
const VID = '3a333333-3333-4333-8333-333333333333';
const content = (over: object = {}) => ({
  prompt: 'You are the Admissions follow-up agent. {prompt}', first_message: 'Thanks for your interest in Colaberry.', disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.",
  kb_refs: [], tool_permissions: ['next_open_strategy_slots'], engine: 'conversation_relay', engine_config: { promptShell: true }, voice_id: 'UgBBYS2sOqTuMpoF3BR0',
  language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600, ...over,
});
const version = (over: Partial<StoredVersion> = {}, c: object = {}): StoredVersion => ({ id: VID, status: 'draft', agentKey: 'edu-cory-outbound', brandSlug: 'colaberry', content: content(c), ...over });
const tool = (name: string, readOnly = true) => ({ def: { name, description: '', input_schema: { type: 'object' } }, readOnly, schema: {}, run: async () => '' }) as unknown as RegisteredTool;

describe('versionSession', () => {
  it('a draft renders with its greeting, the test script for its {prompt}, its voice and language, and only granted read-only tools', () => {
    const r = versionSession(version(), 'conversation_relay', [tool('next_open_strategy_slots'), tool('book_meeting', false)]);
    if (!r.ok) throw new Error(r.reason);
    expect(r.spec.profile).toMatchObject({ versionId: VID, voice: 'UgBBYS2sOqTuMpoF3BR0', language: 'en-US' });
    expect(r.spec.profile.greeting).toMatch(/I'm an AI, not a person/);
    expect(r.spec.profile.system).toContain(TEST_SHELL_PROMPT);
    expect(r.spec.profile.system.endsWith(SAFETY_SUFFIX)).toBe(true);
    expect(r.spec.tools.map((t) => t.def.name)).toEqual(['next_open_strategy_slots']);
  });
  it.each<[string, StoredVersion | null, string, string]>([
    ['no such version', null, 'conversation_relay', 'version_not_found'],
    ['a retired version', version({ status: 'retired' }), 'conversation_relay', 'version_retired'],
    ['another engine than the version', version(), 'openai_realtime', 'engine_mismatch'],
    ['content that no longer validates', version({}, { disclosure: 'Hello there.' }), 'conversation_relay', 'version_content_invalid'],
  ])('%s is refused', (_n, v, engine, reason) => expect(versionSession(v, engine, [])).toMatchObject({ ok: false, reason }));
});

function deps(over: Partial<TestLabDeps> = {}) {
  let n = 0;
  const pinned = new Map<string, unknown>();
  const d: TestLabDeps = {
    config: () => ON, ci: () => false, withLock: (fn) => fn(), countAttempts: async () => 0, countInFlight: async () => 0, gatewayDeps: () => ({}) as never,
    authorize: jest.fn(async () => ({ outcome: 'authorized', replay: false, reservationId: 'r', dispatch: { callId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` } })) as never,
    insertCall: jest.fn(async () => undefined), provider: () => ({}) as VoiceProvider,
    dispatch: jest.fn(async (a: { dispatch: { callId: string } }) => ({ outcome: 'accepted', callId: a.dispatch.callId, providerCallId: 'CA' + 'a'.repeat(32), acceptedAt: '' })) as never,
    recordOutcome: jest.fn(async () => undefined), log: () => undefined,
    loadVersion: jest.fn(async () => version()), registeredTools: () => [tool('next_open_strategy_slots')],
    pin: jest.fn((id: string, s: unknown) => { pinned.set(id, s); }) as never, unpin: jest.fn((id: string) => { pinned.delete(id); }) as never,
    ...over,
  };
  return { d, pinned };
}
const body = (over: object = {}) => ({ runId: 'run-ab13-01', destinationId: 'test-allowed', engine: 'conversation_relay', script: 'smoke', confirm: true, versionId: VID, ...over });

describe('Test Lab call for a version (AB1.3)', () => {
  it('the call is authorized under the version id and pinned to the version before dispatch', async () => {
    const x = deps();
    const r = await startLiveTest(body(), 'admin-1', x.d);
    expect(r.status).toBe(202);
    expect((x.d.authorize as jest.Mock).mock.calls[0][0]).toMatchObject({ profileId: VID, testMode: true, recipientRef: 'approved-destination:test-allowed' });
    const callId = (r.body as { callId: string }).callId;
    expect(x.pinned.get(callId)).toMatchObject({ profile: { versionId: VID, voice: 'UgBBYS2sOqTuMpoF3BR0' } });
    // The call record names the version it spoke (voice_calls.profile_version_id).
    expect((x.d.insertCall as jest.Mock).mock.calls[0][0]).toMatchObject({ callId, profileVersionId: VID });
  });

  it('a refused dispatch unpins; an unknown one keeps the pin so a late answer still speaks the version', async () => {
    const refused = deps({ dispatch: jest.fn(async (a: { dispatch: { callId: string } }) => ({ outcome: 'refused', callId: a.dispatch.callId, errorClass: 'X', retryable: false, detail: '' })) as never });
    await startLiveTest(body(), 'a', refused.d);
    expect(refused.pinned.size).toBe(0);
    const unknown = deps({ dispatch: jest.fn(async (a: { dispatch: { callId: string } }) => ({ outcome: 'unknown', callId: a.dispatch.callId, errorClass: 'TimeoutError', detail: '' })) as never });
    await startLiveTest(body(), 'a', unknown.d);
    expect(unknown.pinned.size).toBe(1);
  });

  it('a full session store refuses cleanly (503), records the attempt as refused, and dials nothing', async () => {
    const x = deps({ pin: jest.fn(() => { throw Object.assign(new Error('too many pinned calls'), { name: 'SessionStoreFull' }); }) as never });
    expect(await startLiveTest(body(), 'a', x.d)).toEqual({ status: 503, body: { error: 'TestRefused', reason: 'session_store_full' } });
    expect(x.d.dispatch).not.toHaveBeenCalled();
    const callId = (x.d.insertCall as jest.Mock).mock.calls[0][0].callId;
    expect(x.d.recordOutcome).toHaveBeenCalledWith(callId, 'refused', 'SessionStoreFull');
  });

  it('a bad version is refused BEFORE anything is reserved or dialed', async () => {
    const x = deps({ loadVersion: jest.fn(async () => version({ status: 'retired' })) });
    expect(await startLiveTest(body(), 'a', x.d)).toEqual({ status: 409, body: { error: 'TestRefused', reason: 'version_retired' } });
    expect(x.d.authorize).not.toHaveBeenCalled();
    expect(x.d.dispatch).not.toHaveBeenCalled();
  });

  it('every Test Lab rule still applies: CI refused, and no version id = the frozen test profile, nothing pinned', async () => {
    const ci = deps({ ci: () => true });
    expect((await startLiveTest(body(), 'a', ci.d)).status).toBe(403);
    const plain = deps();
    const { versionId: _v, ...noVersion } = body();
    expect((await startLiveTest(noVersion, 'a', plain.d)).status).toBe(202);
    expect(plain.d.loadVersion).not.toHaveBeenCalled();
    expect(plain.pinned.size).toBe(0);
    expect((plain.d.insertCall as jest.Mock).mock.calls[0][0]).toMatchObject({ profileVersionId: null });
  });
});
