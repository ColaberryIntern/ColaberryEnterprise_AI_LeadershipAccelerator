import { sequelize } from '../../../config/database';
import { isKillSwitchActiveStrict } from '../../launchSafety';
import { tapVoiceLog } from '../../voice/ops/opsMetrics';
import { authorizeVoiceCall, dispatchAuthorized, type GatewayDeps } from '../../voice/gateway/voiceGateway';
import { productionDirectProvider } from '../../voice/gateway/directEngineProvider';
import { reserveDial, transitionReservation } from '../../voice/gateway/voiceReservation';
import { hashDestination } from '../../voice/gateway/destinationHash';
import { pinSession, unpinSession } from '../../voice/rollout/callSessions';
import { FROM_NUMBER_REF } from '../../voice/phoneMock/phoneMockService';
import { destinationOptedOut } from '../../voice/phoneMock/phoneMockStore';
import { sequelizeKnowledgeStore } from '../packDemoStore';
import { callsAvailable, CALLS_PER_NUMBER_24H, loadPackCallConfig, PACK_CALL_PATH, PACK_CALL_PURPOSE, PACK_CALL_TENANT_ID, REF_PREFIX, type PackCallConfig } from './packCallConfig';
import { MAX_SECONDS, PACK_CALL_VERSION } from './packCallProfile';
import { consentGiven, phoneForRef, sequelizePackCallStore } from './packCallStore';
import { checkVerification, defaultVerifyDeps, startVerification } from './packCallVerify';
import type { PackCallDeps } from './packCallService';

/**
 * The real wiring for "Call me now" (SP1.10), mirroring phoneMockService's mockGatewayDeps / productionMockDeps:
 * the same direct engine (conversation_relay), the same owned number ref the Career Prep phone mock dials from, the
 * same opt-out check by destination hash, and the gateway's own reservation caps (per number a day, the daily cap).
 */
export const log = (line: Record<string, unknown>): void =>
  (line.level === 'warn' || line.level === 'error' ? console.warn : console.log)(JSON.stringify(tapVoiceLog({ service: 'solution-pack-call', ...line })));

export function packCallGatewayDeps(c: PackCallConfig): GatewayDeps {
  const refNo = (ref: string) => (ref.startsWith(REF_PREFIX) ? ref.slice(REF_PREFIX.length) : '');
  return {
    mode: 'direct',
    now: () => new Date(),
    killSwitch: isKillSwitchActiveStrict,
    voiceEnabled: () => callsAvailable(c),
    pathAllowed: (p) => p === PACK_CALL_PATH,
    resolveDestination: async (ref) => ({ e164: await phoneForRef(refNo(ref)), timezone: 'America/Chicago' }),
    // The visitor pressed "Call me" after verifying the number: a call they asked for, so no call-hours window, exactly
    // as the phone mock ('requested' lifts call hours only; consent, opt-outs and caps still apply).
    exemptionFor: async () => 'requested',
    consentFor: async (req) => ((await consentGiven(refNo(req.recipientRef))) ? 'granted' : 'missing'),
    suppressedFor: async (_req, e164) => destinationOptedOut(hashDestination(e164)),
    resolveRoute: async () => ({ routeId: null, profileVersionId: PACK_CALL_VERSION, engine: 'conversation_relay', fromNumberRef: FROM_NUMBER_REF, maxDurationSeconds: MAX_SECONDS,
      caps: { perDestination24h: CALLS_PER_NUMBER_24H, perRoutePerDay: null, perTenantPerDay: c.dailyCap } }),
    reserve: reserveDial,
    transition: transitionReservation,
    log: (e) => log({ level: 'info', service: 'voice-gateway', ...e }),
  };
}

export function productionPackCallDeps(): PackCallDeps {
  const verify = defaultVerifyDeps();
  return {
    config: () => loadPackCallConfig(),
    store: sequelizePackCallStore,
    findDemo: (sessionId) => sequelizeKnowledgeStore.findDemo(sessionId),
    hash: (e164) => hashDestination(e164),
    optedOut: destinationOptedOut,
    verify: { start: (e164) => startVerification(e164, verify), check: (e164, code) => checkVerification(e164, code, verify) },
    provider: () => productionDirectProvider('conversation_relay'),
    gatewayDeps: packCallGatewayDeps,
    authorize: authorizeVoiceCall,
    dispatch: dispatchAuthorized,
    insertCall: async (callId, rowId, refNo) => {
      await sequelize.query(
        `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, consent_ref, purpose, state, test_mode, direction)
         VALUES (:callId, :t, 'conversation_relay', :key, :ref, :consent, :purpose, 'dispatching', FALSE, 'outbound') ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
        { replacements: { callId, t: PACK_CALL_TENANT_ID, key: `sp-call:${rowId}`, ref: `${REF_PREFIX}${refNo}`, consent: `visitor-verified:${rowId}`, purpose: PACK_CALL_PURPOSE } });
    },
    setCallState: async (callId, state, errorClass) => {
      await sequelize.query("UPDATE voice_calls SET state = :s, error_class = :ec, updated_at = NOW() WHERE id = :id AND state = 'dispatching'", { replacements: { id: callId, s: state, ec: errorClass } });
    },
    pin: pinSession,
    unpin: unpinSession,
    log,
    now: () => new Date(),
  };
}
