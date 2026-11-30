import { rolloutDial, isGoverned, type RolloutDialDeps, type RolloutParams } from '../rolloutDial';
import type { Allocation } from '../allocation';
import { loadVoiceConfig } from '../../voiceConfig';

const PHONE = '+15555550123';
const ON = { VOICE_STUDIO_ENABLED: 'true', VOICE_ROLLOUT_ENABLED: 'true', VOICE_ROLLOUT_PATHS: 'agent-tool', VOICE_ROLLOUT_FROM_NUMBER_REF: 'test-line' };
const P: RolloutParams = { pathKey: 'agent-tool', callType: 'callback', dialPhone: PHONE, rollout: { leadId: 42, idempotencyKey: 'agent_tool:cory:42:abc:2026-11-30' }, prompt: 'hi' };
const direct = (reason = 'canary'): Allocation => ({ provider: 'direct', engine: 'conversation_relay', routeId: 'r1', versionId: 'v1', reason, bucket: 3, claimId: 'claim1' });
const legacy = (reason: string): Allocation => ({ provider: 'synthflow_legacy', reason, bucket: 3, claimId: 'claim1' });

function deps(over: Partial<RolloutDialDeps> = {}, env: Record<string, string> = ON) {
  const d = {
    tenantId: 't1',
    config: () => loadVoiceConfig(env),
    testOverrides: jest.fn(async () => ({ enabled: false, phone: null })),
    leadPhone: jest.fn(async () => PHONE),
    directReady: () => true,
    allocate: jest.fn(async () => direct()),
    releaseClaim: jest.fn(async () => undefined),
    dispatch: jest.fn(async () => ({ outcome: 'accepted' as const, callId: 'c1' })),
    log: jest.fn(),
    ...over,
  };
  return d;
}
const skipped = (reason: string) => ({ kind: 'done', result: { success: true, data: { skipped: true, reason } } });

describe('rolloutDial: which calls are governed', () => {
  it('not governed when the switch is off or the path is not listed: triggerVoiceCall carries on unchanged', async () => {
    expect(await rolloutDial(P, deps({}, { ...ON, VOICE_ROLLOUT_ENABLED: 'false' }))).toEqual({ kind: 'not_governed' });
    expect(await rolloutDial({ ...P, pathKey: 'enterprise-intake' }, deps())).toEqual({ kind: 'not_governed' });
    expect(isGoverned('', loadVoiceConfig(ON))).toBe(false);
  });
  it('a malformed path list governs every path, and every such call is skipped', async () => {
    const env = { ...ON, VOICE_ROLLOUT_PATHS: 'agent tool' };
    for (const pathKey of ['agent-tool', 'interest', 'enterprise-intake']) {
      const d = deps({}, env);
      expect(await rolloutDial({ ...P, pathKey }, d)).toEqual(skipped('rollout_config_invalid'));
      expect(d.dispatch).not.toHaveBeenCalled();
    }
  });
});

describe('rolloutDial: a governed call never reaches Synthflow', () => {
  it.each<[string, Partial<RolloutDialDeps>, Partial<RolloutParams>, Record<string, string>, string]>([
    ['invalid voice config (another setting has a typo)', {}, {}, { ...ON, VOICE_ENGINE_DEFAULT: 'bogus' }, 'rollout_config_invalid'],
    ['malformed switch value', {}, {}, { ...ON, VOICE_ROLLOUT_ENABLED: 'TRUE' }, 'rollout_config_invalid'],
    ['no lead or key (e.g. Maya\'s own dial)', {}, { rollout: undefined }, ON, 'rollout_required'],
    ['a lead id that is not a positive integer', {}, { rollout: { leadId: 0, idempotencyKey: 'k' } }, ON, 'rollout_required'],
    ['global test redirect on', { testOverrides: async () => ({ enabled: true, phone: '+15555550100' }) }, {}, ON, 'rollout_test_mode'],
    ['test settings unreadable', { testOverrides: async () => { throw new Error('db'); } }, {}, ON, 'rollout_test_mode'],
    ['the number differs from the lead record (consent redirect)', {}, { dialPhone: '+15555550199' }, ON, 'rollout_phone_mismatch'],
    ['the lead has no phone on record', { leadPhone: async () => null }, {}, ON, 'rollout_phone_mismatch'],
    ['allocation dials nobody', { allocate: async () => ({ provider: 'none', reason: 'already_claimed', bucket: null }) }, {}, ON, 'already_claimed'],
    ['anything throws', { allocate: async () => { throw new Error('boom'); } }, {}, ON, 'rollout_unavailable'],
  ])('%s -> skipped', async (_n, over, patch, env, reason) => {
    const d = deps(over, env);
    expect(await rolloutDial({ ...P, ...patch }, d)).toEqual(skipped(reason));
    expect(d.dispatch).not.toHaveBeenCalled();
  });

  it.each(['no_route', 'outside_audience', 'outside_canary', 'legacy_mode', 'shadow_is_evaluation_only', 'version_not_published', 'direct_not_ready'])(
    'every Synthflow outcome is blocked and its claim given back: %s', async (reason) => {
      const d = deps({ allocate: jest.fn(async () => legacy(reason)) });
      expect(await rolloutDial(P, d)).toEqual(skipped(`rollout_legacy_blocked:${reason}`));
      expect(d.releaseClaim).toHaveBeenCalledWith('claim1');
      expect(d.dispatch).not.toHaveBeenCalled();
    });

  it('a release failure is logged and the call is still skipped', async () => {
    const d = deps({ allocate: async () => legacy('outside_audience'), releaseClaim: async () => { throw new Error('db'); } });
    expect(await rolloutDial(P, d)).toEqual(skipped('rollout_legacy_blocked:outside_audience'));
  });

  it.each(['live', 'test'])('a %s route is refused while only the approved-list canary is allowed', async (mode) => {
    const d = deps({ allocate: jest.fn(async () => direct(mode)) });
    expect(await rolloutDial(P, d)).toEqual(skipped(`rollout_mode_not_canary:${mode}`));
    expect(d.releaseClaim).toHaveBeenCalledWith('claim1');
    expect(d.dispatch).not.toHaveBeenCalled();
  });
});

describe('rolloutDial: an approved person on the canary', () => {
  it('is allocated for exactly this lead, key, brand and real (not test) call', async () => {
    const d = deps();
    await rolloutDial(P, d);
    expect(d.allocate).toHaveBeenCalledWith({ tenantId: 't1', pathKey: 'agent-tool', brandSlug: 'colaberry', recipientRef: 'lead:42', idempotencyKey: P.rollout!.idempotencyKey, testMode: false }, true);
    expect(d.dispatch).toHaveBeenCalledWith(expect.objectContaining({ leadId: 42, recipientRef: 'lead:42', idempotencyKey: P.rollout!.idempotencyKey, brandSlug: 'colaberry', prompt: 'hi' }));
  });
  it('accepted -> success with the call id', async () => {
    expect(await rolloutDial(P, deps())).toEqual({ kind: 'done', result: { success: true, data: { call_id: 'c1', provider: 'voice_studio', engine: 'conversation_relay' } } });
  });
  it('refused -> skipped with the reason', async () => {
    expect(await rolloutDial(P, deps({ dispatch: async () => ({ outcome: 'refused', reason: 'quiet_hours' }) }))).toEqual(skipped('quiet_hours'));
  });
  it('unknown -> not a success and NO status, so the caller records it unconfirmed and never redials', async () => {
    const v = await rolloutDial(P, deps({ dispatch: async () => ({ outcome: 'unknown', callId: 'c1' }) }));
    expect(v.kind).toBe('done');
    if (v.kind === 'done') { expect(v.result.success).toBe(false); expect(v.result.status).toBeUndefined(); }
  });
  it('is idempotent in shape: the same input gives the same result', async () => {
    expect(await rolloutDial(P, deps())).toEqual(await rolloutDial(P, deps()));
  });
});
