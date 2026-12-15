jest.mock('../../config/env', () => ({
  env: {
    databaseUrl: 'postgres://user:pass@localhost:5432/test',
    nodeEnv: 'test',
    enableVoiceCalls: true,
    voiceCallPaths: 'agent-tool',
    synthflowApiKey: 'test-key',
    synthflowAiFlotationAgentId: 'agent-flotation',
  },
}));
jest.mock('../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../settingsService', () => ({ getTestOverrides: jest.fn().mockResolvedValue({ enabled: false }) }));
jest.mock('../voice/gateway/legacyFacade', () => ({ dispatchLegacyViaGateway: jest.fn(), LEGACY_TENANT_ID: 't-legacy' }));
jest.mock('../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));
// The production wiring cannot be loaded (a broken deploy, a missing module): the governed call must be skipped.
jest.mock('../voice/rollout/directDepsProduction', () => { throw new Error('module failed to load'); });

import { triggerVoiceCall } from '../synthflowService';
import { dispatchLegacyViaGateway } from '../voice/gateway/legacyFacade';

describe('triggerVoiceCall rollout hook: the wiring fails to load (VS4.6)', () => {
  afterEach(() => { delete process.env.VOICE_ROLLOUT_ENABLED; delete process.env.VOICE_ROLLOUT_PATHS; jest.restoreAllMocks(); });

  it('a governed call is skipped with rollout_unavailable, and Synthflow is never asked', async () => {
    process.env.VOICE_ROLLOUT_ENABLED = 'true';
    process.env.VOICE_ROLLOUT_PATHS = 'agent-tool';
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = jest.spyOn(global as never, 'fetch');
    const r = await triggerVoiceCall({ name: 'Test', phone: '5555550123', callType: 'callback', brandSlug: 'agent-tool', prompt: 'Speak as Cory.', rollout: { leadId: 42, idempotencyKey: 'k' } });
    expect(r).toEqual({ success: true, data: { skipped: true, reason: 'rollout_unavailable' } });
    expect(f).not.toHaveBeenCalled();
    expect(dispatchLegacyViaGateway).not.toHaveBeenCalled();
  });
});
