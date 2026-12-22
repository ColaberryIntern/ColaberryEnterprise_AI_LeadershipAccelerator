/**
 * Synthflow retirement (plan cancelled 2026-12-19). Four things, each a way the old account
 * could still be contacted:
 *  1. the switch itself fails closed (only the exact word "false" re-enables Synthflow);
 *  2. triggerVoiceCall never reaches Synthflow (fetch or legacy gateway) while retired,
 *     but a VOICE_ROLLOUT_PATHS path still reaches the direct engine exactly as before;
 *  3. fetchSynthflowCall (used by the flotation, internship and agent-comms reconcilers)
 *     makes no request and answers "cannot reconcile right now" (null);
 *  4. the health check reports Synthflow as retired (ok) instead of pinging the dead account.
 */
jest.mock('../../config/env', () => ({
  env: {
    databaseUrl: 'postgres://user:pass@localhost:5432/test',
    nodeEnv: 'test',
    enableVoiceCalls: true,
    voiceCallPaths: 'interest,agent-tool',
    synthflowApiKey: 'test-key',
    synthflowInterestAgentId: 'agent-interest',
    // Known coupling (not changed here): the direct-engine branch runs AFTER the API-key and
    // agent-id checks, so a rollout path still needs both set. Never remove them from the env.
    synthflowAiFlotationAgentId: 'agent-flotation',
  },
}));
jest.mock('../launchSafety', () => { const __m = ({ isKillSwitchActive: jest.fn().mockResolvedValue(false) }); return { ...__m, isKillSwitchActiveStrict: () => __m.isKillSwitchActive() }; });
jest.mock('../settingsService', () => ({ getTestOverrides: jest.fn().mockResolvedValue({ enabled: false }) }));
jest.mock('../voice/gateway/legacyFacade', () => ({ dispatchLegacyViaGateway: jest.fn(), LEGACY_TENANT_ID: 't-legacy' }));
jest.mock('../aiEventService', () => ({ emitAiEvent: jest.fn().mockResolvedValue(undefined) }));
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

import fs from 'fs';
import path from 'path';
import { triggerVoiceCall, fetchSynthflowCall } from '../synthflowService';
import { dispatchLegacyViaGateway } from '../voice/gateway/legacyFacade';
import { isSynthflowRetired, retiredHealthCheck, SYNTHFLOW_RETIRED_REASON } from '../voice/synthflowRetirement';

const facade = dispatchLegacyViaGateway as jest.Mock;
const INTEREST = { name: 'Test', phone: '5555550123', callType: 'interest' as const };
const AGENT_TOOL = { name: 'Test', phone: '5555550123', callType: 'callback' as const, brandSlug: 'agent-tool', prompt: 'Speak as Cory.' };
const ROLLOUT = { leadId: 42, idempotencyKey: 'agent_tool:cory:42:abc:2026-12-22' };
const ENV_KEYS = ['SYNTHFLOW_RETIRED', 'VOICE_ROLLOUT_ENABLED', 'VOICE_ROLLOUT_PATHS', 'VOICE_GATEWAY_LEGACY_ENABLED'];

let logSpy: jest.SpyInstance;
beforeEach(() => { logSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  jest.restoreAllMocks();
  facade.mockReset(); allocate.mockReset(); dispatch.mockReset();
});

describe('the switch fails closed', () => {
  it.each([
    [undefined, true], ['', true], ['true', true], ['no', true], ['0', true], ['flase', true],
    ['false', false], ['FALSE', false], [' false ', false],
  ])('SYNTHFLOW_RETIRED=%p -> retired %p', (value, retired) => {
    expect(isSynthflowRetired(value as string | undefined)).toBe(retired);
  });

  it('reads the environment when no value is passed (unset = retired)', () => {
    delete process.env.SYNTHFLOW_RETIRED;
    expect(isSynthflowRetired()).toBe(true);
    process.env.SYNTHFLOW_RETIRED = 'false';
    expect(isSynthflowRetired()).toBe(false);
  });
});

describe('triggerVoiceCall while retired', () => {
  it('skips with synthflow_retired, never fetches, and logs the skip', async () => {
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall(INTEREST)).toEqual({ success: true, data: { skipped: true, reason: SYNTHFLOW_RETIRED_REASON } });
    expect(f).not.toHaveBeenCalled();
    expect(facade).not.toHaveBeenCalled();
    const line = JSON.parse(String(logSpy.mock.calls.find((c) => String(c[0]).includes('synthflow_retired_skip'))?.[0]));
    expect(line).toMatchObject({ level: 'warn', service: 'synthflow', event: 'synthflow_retired_skip', outcome: 'skipped', context: { operation: 'trigger_voice_call', call_type: 'interest' } });
  });

  it('the legacy gateway is not asked either, even when it is switched on', async () => {
    process.env.VOICE_GATEWAY_LEGACY_ENABLED = 'true';
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall(INTEREST)).toEqual({ success: true, data: { skipped: true, reason: SYNTHFLOW_RETIRED_REASON } });
    expect(facade).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it('a rollout path still goes to the direct engine, unchanged', async () => {
    process.env.VOICE_ROLLOUT_ENABLED = 'true';
    process.env.VOICE_ROLLOUT_PATHS = 'agent-tool';
    allocate.mockResolvedValue({ provider: 'direct', engine: 'conversation_relay', routeId: 'r1', versionId: 'v1', reason: 'canary', bucket: 3, claimId: 'cl1' });
    dispatch.mockResolvedValue({ outcome: 'accepted', callId: 'vc-1' });
    const f = jest.spyOn(global as never, 'fetch');
    expect(await triggerVoiceCall({ ...AGENT_TOOL, rollout: ROLLOUT })).toMatchObject({ success: true, data: { call_id: 'vc-1', provider: 'voice_studio' } });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(f).not.toHaveBeenCalled();
  });

  it('is idempotent: calling twice skips twice and still never fetches', async () => {
    const f = jest.spyOn(global as never, 'fetch');
    await triggerVoiceCall(INTEREST);
    expect(await triggerVoiceCall(INTEREST)).toEqual({ success: true, data: { skipped: true, reason: SYNTHFLOW_RETIRED_REASON } });
    expect(f).not.toHaveBeenCalled();
  });

  it('rollback: SYNTHFLOW_RETIRED=false restores the old Synthflow dial', async () => {
    process.env.SYNTHFLOW_RETIRED = 'false';
    const f = jest.spyOn(global as never, 'fetch').mockResolvedValue({ ok: true, status: 200, text: async () => '{"call_id":"c_1"}' } as never);
    expect(await triggerVoiceCall(INTEREST)).toMatchObject({ success: true, data: { call_id: 'c_1' } });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('fetchSynthflowCall while retired (the reconcilers)', () => {
  it('returns null and makes no request', async () => {
    const f = jest.spyOn(global as never, 'fetch');
    expect(await fetchSynthflowCall('call-123')).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('an empty id still returns null without logging a retirement skip', async () => {
    expect(await fetchSynthflowCall('')).toBeNull();
    expect(logSpy.mock.calls.some((c) => String(c[0]).includes('synthflow_retired_skip'))).toBe(false);
  });

  it('rollback: SYNTHFLOW_RETIRED=false fetches again', async () => {
    process.env.SYNTHFLOW_RETIRED = 'false';
    const f = jest.spyOn(global as never, 'fetch').mockResolvedValue({ ok: false, status: 404, json: async () => ({}) } as never);
    expect(await fetchSynthflowCall('call-123')).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('the health check', () => {
  it('the retired entry is ok, never critical, and keeps the synthflow_api name the monitor reads', () => {
    expect(retiredHealthCheck()).toEqual({ name: 'synthflow_api', severity: 'ok', detail: expect.stringContaining('retired') });
  });

  // Wiring, asserted on the source as systemHealth.journey.test.ts does: running the real
  // runFullSystemHealthCheck would mean standing up ten unrelated checks.
  it('systemHealthService asks the switch before the Synthflow ping, and the ping sits in the else branch', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'systemHealthService.ts'), 'utf8');
    const ask = src.indexOf('if (isSynthflowRetired()) checks.push(retiredHealthCheck());');
    const ping = src.indexOf("fetch('https://api.synthflow.ai/v2/calls'");
    expect(ask).toBeGreaterThan(-1);
    expect(ping).toBeGreaterThan(ask);
    expect(src.slice(ask, ping)).toContain('else if (env.synthflowApiKey) {');
  });
});
