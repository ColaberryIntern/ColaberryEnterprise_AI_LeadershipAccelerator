// These suites test the legacy Synthflow dispatch, kept behind SYNTHFLOW_RETIRED=false for rollback;
// retirement itself is covered by synthflowRetirement.test.ts.
jest.mock('../voice/synthflowRetirement', () => ({ ...jest.requireActual('../voice/synthflowRetirement'), isSynthflowRetired: () => false }));
jest.mock('../../config/env', () => ({
  env: {
    databaseUrl: 'postgres://user:pass@localhost:5432/test',
    nodeEnv: 'test',
    enableVoiceCalls: true,
    voiceCallPaths: 'interest,agent-tool',
    synthflowApiKey: 'test-key',
    synthflowInterestAgentId: 'agent-interest',
    synthflowAiFlotationAgentId: 'agent-flotation',
  },
}));
jest.mock('../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../settingsService', () => ({ getTestOverrides: jest.fn().mockResolvedValue({ enabled: false }) }));
jest.mock('../voice/gateway/legacyFacade', () => ({ dispatchLegacyViaGateway: jest.fn(), LEGACY_TENANT_ID: 't-legacy' }));
jest.mock('../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));
// The production wiring of the rollout branch: no database here. The allocator says "Synthflow" (outside the list).
const allocate = jest.fn();
const dispatch = jest.fn();
jest.mock('../voice/rollout/directDepsProduction', () => ({
  productionRolloutDeps: () => ({
    tenantId: 't-legacy',
    config: () => (jest.requireActual('../voice/voiceConfig') as typeof import('../voice/voiceConfig')).loadVoiceConfig(),
    testOverrides: async () => ({ enabled: false }),
    leadPhone: async () => '+15555550123',
    directReady: () => true,
    allocate,
    releaseClaim: async () => undefined,
    dispatch,
    log: () => undefined,
  }),
}));

import { triggerVoiceCall } from '../synthflowService';
import { dispatchLegacyViaGateway } from '../voice/gateway/legacyFacade';

/**
 * VS4.6 (owner option A): on a VOICE_ROLLOUT_PATHS path triggerVoiceCall NEVER reaches Synthflow, by the
 * direct fetch or the legacy gateway; every other path is unchanged.
 */
const facade = dispatchLegacyViaGateway as jest.Mock;
const AGENT_TOOL = { name: 'Test', phone: '5555550123', callType: 'callback' as const, brandSlug: 'agent-tool', prompt: 'Speak as Cory.' };
const ROLLOUT = { leadId: 42, idempotencyKey: 'agent_tool:cory:42:abc:2026-11-30' };
const okFetch = () => jest.spyOn(global as never, 'fetch').mockResolvedValue({ ok: true, status: 200, text: async () => '{"call_id":"c_1"}' } as never);

describe('triggerVoiceCall rollout hook (VS4.6)', () => {
  afterEach(() => {
    for (const k of ['VOICE_ROLLOUT_ENABLED', 'VOICE_ROLLOUT_PATHS', 'VOICE_GATEWAY_LEGACY_ENABLED', 'VOICE_ENGINE_DEFAULT']) delete process.env[k];
    jest.restoreAllMocks();
    facade.mockReset(); allocate.mockReset(); dispatch.mockReset();
  });
  const governed = () => { process.env.VOICE_ROLLOUT_ENABLED = 'true'; process.env.VOICE_ROLLOUT_PATHS = 'agent-tool'; };

  it('switch OFF: the agent-tool call goes to Synthflow exactly as before', async () => {
    const f = okFetch();
    expect(await triggerVoiceCall({ ...AGENT_TOOL, rollout: ROLLOUT })).toMatchObject({ success: true, data: { call_id: 'c_1' } });
    expect(f).toHaveBeenCalledTimes(1);
    expect(allocate).not.toHaveBeenCalled();
  });

  it('switch ON, a path that is not governed: unchanged', async () => {
    governed();
    const f = okFetch();
    await triggerVoiceCall({ name: 'Test', phone: '5555550123', callType: 'interest' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(allocate).not.toHaveBeenCalled();
  });

  it.each([
    ['without a lead (Maya\'s own dial)', undefined, 'rollout_required'],
    ['outside the approved list', ROLLOUT, 'rollout_legacy_blocked:outside_audience'],
  ])('switch ON, governed, %s: skipped, and Synthflow is never asked (fetch or gateway)', async (_n, rollout, reason) => {
    governed();
    process.env.VOICE_GATEWAY_LEGACY_ENABLED = 'true';
    allocate.mockResolvedValue({ provider: 'synthflow_legacy', reason: 'outside_audience', bucket: 3, claimId: 'cl1' });
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall({ ...AGENT_TOOL, rollout })).toEqual({ success: true, data: { skipped: true, reason } });
    expect(f).not.toHaveBeenCalled();
    expect(facade).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('switch ON, an approved person: the direct engine places it and Synthflow is never asked', async () => {
    governed();
    allocate.mockResolvedValue({ provider: 'direct', engine: 'conversation_relay', routeId: 'r1', versionId: 'v1', reason: 'canary', bucket: 3, claimId: 'cl1' });
    dispatch.mockResolvedValue({ outcome: 'accepted', callId: 'vc-1' });
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall({ ...AGENT_TOOL, rollout: ROLLOUT })).toMatchObject({ success: true, data: { call_id: 'vc-1', provider: 'voice_studio' } });
    expect(f).not.toHaveBeenCalled();
    expect(dispatch.mock.calls[0][0]).toMatchObject({ leadId: 42, recipientRef: 'lead:42', idempotencyKey: ROLLOUT.idempotencyKey, variables: expect.objectContaining({ prompt: 'Speak as Cory.' }) });
  });

  it('switch ON but another voice setting is invalid: governed calls are skipped, not sent to Synthflow', async () => {
    governed();
    process.env.VOICE_ENGINE_DEFAULT = 'bogus';
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall({ ...AGENT_TOOL, rollout: ROLLOUT })).toEqual({ success: true, data: { skipped: true, reason: 'rollout_config_invalid' } });
    expect(f).not.toHaveBeenCalled();
  });
});
