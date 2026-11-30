/**
 * The production DirectDepsIo (VS4.6): real database, consent check, kill switch, reservation, carrier and tools.
 * Kept apart from directDeps.ts so its rules stay unit-tested without a database. Every import is the same one
 * the Test Lab and the legacy facade already use in production.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { env } from '../../../config/env';
import { normalizePhone } from '../../../utils/phone';
import { isKillSwitchActiveStrict } from '../../launchSafety';
import { isStaffAlertNumber } from '../voiceDialGuard';
import { isVoicePathAllowed } from '../voiceCallPaths';
import { loadVoiceConfig } from '../voiceConfig';
import { reserveDial, transitionReservation } from '../gateway/voiceReservation';
import { productionDirectProvider } from '../gateway/directEngineProvider';
import { registeredToolsFor } from '../engines/engineTools';
import { tapVoiceLog } from '../ops/opsMetrics';
import { allocateCall, confirmDirect, releaseClaim } from './rolloutStore';
import { leadDirectDeps, rolloutDirectReady, type DirectDepsIo } from './directDeps';
import { dispatchDirect } from './directDispatch';
import type { RolloutDialDeps } from './rolloutDial';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { getTestOverrides } from '../../settingsService';

/** The production wiring of the triggerVoiceCall rollout branch. */
export function productionRolloutDeps(): RolloutDialDeps {
  const io = productionDirectIo();
  return {
    tenantId: LEGACY_TENANT_ID,
    config: () => loadVoiceConfig(),
    testOverrides: async () => { const t = await getTestOverrides(); return { enabled: !!t.enabled, phone: t.phone ?? null }; },
    leadPhone: async (leadId) => {
      const [l] = await io.select<{ phone: string | null }>('SELECT phone FROM leads WHERE id = :id', { id: leadId });
      return l ? io.normalizePhone(l.phone) : null;
    },
    directReady: rolloutDirectReady,
    allocate: (r, ready) => allocateCall(sequelize, r, ready),
    releaseClaim: (claimId) => releaseClaim(sequelize, LEGACY_TENANT_ID, claimId, false),
    dispatch: (r) => dispatchDirect(r, leadDirectDeps({
      tenantId: r.tenantId, routeId: r.allocation.routeId, versionId: r.allocation.versionId, engine: r.allocation.engine,
      pathKey: r.pathKey, leadId: r.leadId, recipientRef: r.recipientRef, idempotencyKey: r.idempotencyKey, purpose: r.purpose,
    }, io)),
    log: io.log,
  };
}

export function productionDirectIo(): DirectDepsIo {
  return {
    select: async <T>(sql: string, replacements: Record<string, unknown>): Promise<T[]> => (await sequelize.query(sql, { replacements, type: QueryTypes.SELECT })) as unknown as T[],
    exec: async (sql, replacements) => { await sequelize.query(sql, { replacements }); },
    normalizePhone: (raw) => normalizePhone(raw ?? null),
    consent: async (leadId, phone) => {
      const { checkPhoneConsent } = await import('../../mayaTools/outboundConsent');
      const c = await checkPhoneConsent(leadId, 'voice', phone, { source: 'voice-rollout' });
      return { allowed: c.allowed, reason: c.reason };
    },
    config: () => loadVoiceConfig(),
    voiceCallsEnabled: () => env.enableVoiceCalls,
    pathAllowed: (p) => isVoicePathAllowed(p),
    killSwitch: isKillSwitchActiveStrict,
    staffNumber: isStaffAlertNumber,
    reserve: reserveDial,
    transition: transitionReservation,
    // Re-checked under the route lock right before the carrier is asked; readiness is re-read, not remembered.
    confirm: (tenantId, claimId) => confirmDirect(sequelize, tenantId, claimId, rolloutDirectReady(loadVoiceConfig())),
    releaseClaim: (tenantId, claimId, reserved) => releaseClaim(sequelize, tenantId, claimId, reserved),
    provider: productionDirectProvider,
    registeredTools: () => registeredToolsFor('conversation_relay'),
    knowledgeTools: (kbRefs) => (require('../knowledge/agentKnowledgeTool') as typeof import('../knowledge/agentKnowledgeTool')).productionKnowledgeTools(kbRefs),
    log: (line) => (line.level === 'warn' || line.level === 'error' ? console.warn : console.log)(JSON.stringify(tapVoiceLog({ service: 'voice-rollout', ...line }))),
  };
}
