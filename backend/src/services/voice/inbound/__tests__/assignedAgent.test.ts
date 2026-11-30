import { pinAssignedAgent, type AssignedAgentDeps } from '../assignedAgent';
import { answerInbound, type InboundDeps } from '../inboundRuntime';
import type { StoredVersion } from '../../testlab/versionSession';
import type { RegisteredTool } from '../../engines/toolBroker';

const NUMBER = { id: 'n1', tenantId: 'test-tenant', numberRef: 'test-line', brandSlug: null, routingPolicy: {} };
const CONTENT = {
  prompt: 'You answer questions from people who call the admissions line. Be brief.', first_message: 'Thanks for calling Colaberry.',
  disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.", kb_refs: [], tool_permissions: [], engine: 'conversation_relay',
  engine_config: {}, voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 5 }, max_call_seconds: 600,
};
const stored = (over: Partial<StoredVersion> = {}, content: object = {}): StoredVersion => ({ id: 'v7', status: 'published', agentKey: 'admissions-inbound', brandSlug: 'colaberry', content: { ...CONTENT, ...content }, ...over });

function deps(v: StoredVersion | null): AssignedAgentDeps & { pinned: Map<string, unknown> } {
  const pinned = new Map<string, unknown>();
  return { pinned, loadAssigned: jest.fn(async () => v), registeredTools: () => [] as RegisteredTool[], pin: jest.fn((id, s) => { pinned.set(id, s); }), recordVersion: jest.fn(async () => undefined) };
}

describe('the agent assigned to a number answers its inbound calls (AB2.2)', () => {
  it('pins the published version (greeting, prompt, voice) for that call and records it on the call row', async () => {
    const d = deps(stored({}, { voice_id: 'Rel4yVoiceOne01' }));
    expect(await pinAssignedAgent('c1', NUMBER, d)).toEqual({ kind: 'pinned', versionId: 'v7' });
    expect(d.pinned.get('c1')).toMatchObject({ profile: { versionId: 'v7', greeting: expect.stringContaining('Thanks for calling Colaberry.'), voice: 'Rel4yVoiceOne01' } });
    expect(d.recordVersion).toHaveBeenCalledWith('c1', 'v7');
  });

  it.each<[string, StoredVersion | null, string]>([
    ['no agent assigned (or none published)', null, 'no_published_agent'],
    ['another brand than the number', stored({ brandSlug: 'opportunitylift' }), 'brand_mismatch'],
    ['an Engine B version (inbound is Engine A only)', stored({}, { engine: 'openai_realtime' }), 'engine_mismatch'],
    ['content that no longer passes today\'s checks', stored({}, { voice_id: 'cedar' }), 'version_content_invalid'],
  ])('%s keeps the frozen test profile, nothing pinned', async (_n, v, reason) => {
    const d = deps(v);
    expect(await pinAssignedAgent('c1', NUMBER, d)).toEqual({ kind: 'test_profile', reason });
    expect(d.pin).not.toHaveBeenCalled();
    expect(d.recordVersion).not.toHaveBeenCalled();
  });

  it('records the version BEFORE pinning: a failed record pins nothing (the call keeps the test profile)', async () => {
    const d = deps(stored());
    (d.recordVersion as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }));
    await expect(pinAssignedAgent('c1', NUMBER, d)).rejects.toMatchObject({ name: 'SequelizeConnectionError' });
    expect(d.pin).not.toHaveBeenCalled();
  });

  it('a branded number takes only an agent of that brand', async () => {
    expect(await pinAssignedAgent('c1', { ...NUMBER, brandSlug: 'colaberry' }, deps(stored()))).toMatchObject({ kind: 'pinned' });
  });
});

describe('answerInbound uses the assignment, and a failure there never breaks the call', () => {
  const base = (assignAgent?: InboundDeps['assignAgent']) => {
    const log = jest.fn();
    const d: InboundDeps = {
      findNumber: async () => NUMBER,
      facts: () => ({ testTenantId: 'test-tenant', studioEnabled: true, testEnabled: true, engineReady: true, transferTarget: undefined, now: new Date('2026-12-01T16:00:00Z') }),
      stopped: async () => false, refuseDial: async () => null, publicBaseUrl: () => undefined,
      openCall: async () => ({ callId: 'c1' }), markFallback: jest.fn(async () => undefined),
      agentTwiml: jest.fn(async () => '<Response><Connect/></Response>'), assignAgent, log,
    };
    return { d, log };
  };
  const policy = { routingPolicy: { inbound: { enabled: true, engine: 'conversation_relay', hours: 'always', fallback: 'message' } } };

  it('assigns BEFORE the answer TwiML is built, then answers with the agent', async () => {
    const order: string[] = [];
    const { d } = base(jest.fn(async () => { order.push('assign'); return { kind: 'pinned' as const, versionId: 'v7' }; }));
    d.findNumber = async () => ({ ...NUMBER, ...policy });
    (d.agentTwiml as jest.Mock).mockImplementation(async () => { order.push('twiml'); return '<Response/>'; });
    await answerInbound({ calledNumber: '+15555550123', callSid: 'CA' + 'b'.repeat(32) }, d);
    expect(order).toEqual(['assign', 'twiml']);
  });

  it('an assignment error is logged and the call still answers (with the test profile)', async () => {
    const { d, log } = base(jest.fn(async () => { throw Object.assign(new Error('db'), { name: 'SequelizeConnectionError' }); }));
    d.findNumber = async () => ({ ...NUMBER, ...policy });
    expect(await answerInbound({ calledNumber: '+15555550123', callSid: 'CA' + 'b'.repeat(32) }, d)).toBe('<Response><Connect/></Response>');
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'voice_inbound_agent_failed', error_class: 'SequelizeConnectionError' }));
    expect(d.markFallback).not.toHaveBeenCalled();
  });
});
