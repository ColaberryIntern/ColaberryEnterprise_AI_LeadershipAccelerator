/**
 * The rollout branch of triggerVoiceCall (VS4.6, owner option A 2026-11-30).
 *
 * A "governed" call is one whose path key is in VOICE_ROLLOUT_PATHS while VOICE_ROLLOUT_ENABLED is exactly "true"
 * (read even when the rest of the voice config is invalid). For any other call this returns not_governed and
 * triggerVoiceCall carries on exactly as before.
 *
 * For a governed call it FAILS CLOSED. It returns a finished result for every outcome and never "go to Synthflow":
 *   config invalid            -> skipped rollout_config_invalid
 *   no lead id / key          -> skipped rollout_required        (e.g. Maya's own dial, any future caller)
 *   test redirect on/unread   -> skipped rollout_test_mode
 *   dial phone != lead record -> skipped rollout_phone_mismatch  (the direct leg dials the record's number)
 *   allocation none           -> skipped <reason>
 *   allocation legacy (any)   -> skipped rollout_legacy_blocked:<reason>   (missing route, outside the list, ...)
 *   allocation direct         -> dispatchDirect: accepted -> success + call_id; refused -> skipped;
 *                                unknown -> success false with NO status (the caller never redials)
 *   anything throws           -> skipped rollout_unavailable
 * To give a path back to Synthflow, take it out of VOICE_ROLLOUT_PATHS (or turn VOICE_ROLLOUT_ENABLED off).
 *
 * Failure modes handled: every refusal above dials nobody. Not handled here: per-lead time zones (Central for
 * all, directDeps A1) and a restart between dial and answer (pinned sessions are in memory; pre-existing).
 */
import type { Allocation } from './allocation';
import type { DirectCallRequest, DirectResult } from './directDispatch';
import type { RouteRequest } from './rolloutStore';
import { ALL_PATHS, type VoiceConfig } from '../voiceConfig';
import { subjectRefFrom } from '../../identity/identifierPrecedence';

export const ROLLOUT_TENANT_BRAND = 'colaberry';

export interface RolloutParams {
  pathKey: string;
  callType: string;
  /** The normalized number triggerVoiceCall is about to dial. */
  dialPhone: string;
  rollout?: { leadId: number; idempotencyKey: string };
  prompt?: string;
  variables?: Record<string, string>;
}

export interface RolloutResponse { success: boolean; data?: Record<string, unknown>; error?: string; status?: number }
export type RolloutVerdict = { kind: 'not_governed' } | { kind: 'done'; result: RolloutResponse };

export interface RolloutDialDeps {
  tenantId: string;
  config: () => VoiceConfig;
  /** The global test-mode redirect. Throws when unreadable. */
  testOverrides: () => Promise<{ enabled: boolean; phone?: string | null }>;
  /** The lead record's phone, normalized; null = none. */
  leadPhone: (leadId: number) => Promise<string | null>;
  directReady: (c: VoiceConfig) => boolean;
  allocate: (r: RouteRequest, directReady: boolean) => Promise<Allocation>;
  releaseClaim: (claimId: string) => Promise<void>;
  dispatch: (r: DirectCallRequest) => Promise<DirectResult>;
  log: (line: Record<string, unknown>) => void;
}

export function isGoverned(pathKey: string, c: Pick<VoiceConfig, 'rolloutRequestedPaths'>): boolean {
  if (c.rolloutRequestedPaths.includes(ALL_PATHS)) return true; // the path list could not be read: govern every call
  return !!pathKey && c.rolloutRequestedPaths.includes(pathKey);
}

export async function rolloutDial(p: RolloutParams, d: RolloutDialDeps): Promise<RolloutVerdict> {
  let c: VoiceConfig;
  try { c = d.config(); } catch { return skip('rollout_config_invalid', p, d); }
  if (!isGoverned(p.pathKey, c)) return { kind: 'not_governed' };
  try {
    if (!c.valid) return skip('rollout_config_invalid', p, d);
    if (!p.rollout || !Number.isInteger(p.rollout.leadId) || p.rollout.leadId <= 0 || !p.rollout.idempotencyKey) return skip('rollout_required', p, d);
    const { leadId, idempotencyKey } = p.rollout;

    let redirect: boolean;
    try { const t = await d.testOverrides(); redirect = !!(t.enabled && t.phone); } catch { redirect = true; }
    if (redirect) return skip('rollout_test_mode', p, d);

    const onRecord = await d.leadPhone(leadId);
    if (!onRecord || onRecord !== p.dialPhone) return skip('rollout_phone_mismatch', p, d);

    const recipientRef = subjectRefFrom({ leadId }); // the one place subject keys are built (identifierPrecedence T208)
    if (!recipientRef) return skip('rollout_required', p, d);
    const a = await d.allocate({ tenantId: d.tenantId, pathKey: p.pathKey, brandSlug: ROLLOUT_TENANT_BRAND, recipientRef, idempotencyKey, testMode: false }, d.directReady(c));
    if (a.provider === 'none') return skip(a.reason, p, d);
    if (a.provider === 'synthflow_legacy') {
      // Nothing was dialed: give the claim back so it does not hold the key (best effort; a failure only finishes the key).
      if (a.claimId) { try { await d.releaseClaim(a.claimId); } catch (e) { d.log({ level: 'error', event: 'voice_rollout_release_failed', outcome: 'failure', error_class: (e as Error).name || 'DatabaseError' }); } }
      return skip(`rollout_legacy_blocked:${a.reason}`, p, d);
    }

    // Owner option A: only an approved-list canary may dial through here. A route set to live (or test) would reach
    // anyone; that is a separate owner decision, so it is refused until this rule is deliberately changed.
    if (a.reason !== 'canary') {
      if (a.claimId) { try { await d.releaseClaim(a.claimId); } catch (e) { d.log({ level: 'error', event: 'voice_rollout_release_failed', outcome: 'failure', error_class: (e as Error).name || 'DatabaseError' }); } }
      return skip(`rollout_mode_not_canary:${a.reason}`, p, d);
    }
    const r = await d.dispatch({
      allocation: a, tenantId: d.tenantId, brandSlug: ROLLOUT_TENANT_BRAND, pathKey: p.pathKey, callType: p.callType, purpose: `rollout ${p.callType}`,
      leadId, recipientRef, idempotencyKey, prompt: p.prompt, variables: p.variables,
    });
    d.log({ level: 'info', event: 'voice_rollout_dispatched', outcome: r.outcome, path: p.pathKey, engine: a.engine, reason: 'reason' in r ? r.reason : undefined });
    if (r.outcome === 'accepted') return { kind: 'done', result: { success: true, data: { call_id: r.callId, provider: 'voice_studio', engine: a.engine } } };
    if (r.outcome === 'refused') return { kind: 'done', result: { success: true, data: { skipped: true, reason: r.reason, ...(r.callId ? { call_id: r.callId } : {}) } } };
    // Unknown: the phone may ring. No status, so the caller records it as unconfirmed and never dials again.
    return { kind: 'done', result: { success: false, error: 'direct call outcome unknown: reconcile before any retry', data: { call_id: r.callId, provider: 'voice_studio' } } };
  } catch (e) {
    d.log({ level: 'error', event: 'voice_rollout_failed', outcome: 'failure', error_class: (e as Error).name || 'RolloutError', path: p.pathKey });
    return skip('rollout_unavailable', p, d);
  }
}

/**
 * triggerVoiceCall's one-line entry: undefined = not governed (carry on unchanged); otherwise the finished result.
 * The production wiring is loaded only for a governed call, so other paths pay nothing.
 */
export async function governedCallResult(
  p: Omit<RolloutParams, 'variables'> & { customVariables?: ReadonlyArray<{ key: string; value: string }> },
  config: () => VoiceConfig,
): Promise<RolloutResponse | undefined> {
  if (!isGoverned(p.pathKey, config())) return undefined;
  let deps: RolloutDialDeps;
  try {
    deps = (await import('./directDepsProduction')).productionRolloutDeps();
  } catch (e) {
    console.warn(JSON.stringify({ level: 'error', service: 'voice-rollout', event: 'voice_rollout_wiring_failed', outcome: 'failure', error_class: (e as Error).name || 'ImportError' }));
    return { success: true, data: { skipped: true, reason: 'rollout_unavailable' } };
  }
  const variables = Object.fromEntries((p.customVariables ?? []).map((v) => [v.key, v.value]));
  const v = await rolloutDial({ ...p, variables }, deps);
  return v.kind === 'done' ? v.result : { success: true, data: { skipped: true, reason: 'rollout_config_invalid' } };
}

function skip(reason: string, p: RolloutParams, d: Pick<RolloutDialDeps, 'log'>): RolloutVerdict {
  d.log({ level: 'warn', event: 'voice_rollout_skipped', outcome: 'skipped', error_class: 'RolloutSkipped', reason, path: p.pathKey });
  return { kind: 'done', result: { success: true, data: { skipped: true, reason } } };
}
