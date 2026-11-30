/**
 * Production wiring for one direct-engine call to a LEAD (VS4.6, owner option A 2026-11-30): the gateway facts
 * and the bookkeeping dispatchDirect needs, built for exactly one allocated request.
 *
 *   - Destination: the lead's own phone from the lead record, never a number handed in by the caller. Only the
 *     reference this request was allocated for resolves; anything else resolves to nobody.
 *   - Time zone: America/Chicago for every lead (ASSUMPTION A1, logged in the run plan). Leads carry no zone, and
 *     this is the same Central call-hours rule the legacy dial guard applies to every call today. A per-lead zone
 *     is required before an audience outside Central-time staff.
 *   - Consent: the same check the agent call tool runs (checkPhoneConsent, voice). Unreadable = the fact is
 *     unavailable, so the gateway blocks.
 *   - Suppression: an unsubscribed lead, or a lead who said "don't call me" on any earlier real call.
 *   - Caps: 2 per person per day, 10 per route per day, 20 per tenant per day (ASSUMPTION A2).
 *   - The from-number is VOICE_ROLLOUT_FROM_NUMBER_REF (a voice_numbers.number_ref; server configuration, so a
 *     console save of the route can never erase it); unset = route not configured, nobody is dialed.
 *
 * dispatchDirect calls gateway.resolveRoute({} as never) for the from-number and caps, so resolveRoute here is a
 * per-request closure that ignores its argument.
 */
import type { GatewayDeps } from '../gateway/voiceGateway';
import type { DirectDispatchDeps, LoadedVersion } from './directDispatch';
import type { VoiceProvider } from '../contracts/providers';
import type { RegisteredTool } from '../engines/toolBroker';
import type { VoiceConfig } from '../voiceConfig';
import { anchorFromRef } from '../../identity/identifierPrecedence';

export const LEAD_TIMEZONE = 'America/Chicago';
export const LEAD_CAPS = { perDestination24h: 2, perRoutePerDay: 10, perTenantPerDay: 20 } as const;
export const CONSENT_REF = 'agent-tool-consent-check';

export interface LeadDialRequest {
  tenantId: string; routeId: string; versionId: string; engine: 'conversation_relay' | 'openai_realtime';
  pathKey: string; leadId: number; recipientRef: string; idempotencyKey: string; purpose: string;
}

/** Everything that touches a database, a provider or another service. Injected so the rules are unit-tested. */
export interface DirectDepsIo {
  select: <T>(sql: string, replacements: Record<string, unknown>) => Promise<T[]>;
  exec: (sql: string, replacements: Record<string, unknown>) => Promise<void>;
  normalizePhone: (raw: string | null | undefined) => string | null;
  consent: (leadId: number, phone: string) => Promise<{ allowed: boolean; reason?: string }>;
  config: () => VoiceConfig;
  voiceCallsEnabled: () => boolean;
  pathAllowed: (pathKey: string) => boolean;
  killSwitch: GatewayDeps['killSwitch'];
  staffNumber: (e164: string) => Promise<boolean>;
  reserve: GatewayDeps['reserve'];
  transition: GatewayDeps['transition'];
  confirm: (tenantId: string, claimId: string) => Promise<boolean>;
  releaseClaim: (tenantId: string, claimId: string, reserved: boolean) => Promise<void>;
  provider: (engine: 'conversation_relay' | 'openai_realtime') => VoiceProvider | { error: string };
  registeredTools: () => readonly RegisteredTool[];
  knowledgeTools: (kbRefs: readonly string[]) => readonly RegisteredTool[];
  log: (line: Record<string, unknown>) => void;
}

const leadRef = (ref: string): number | null => anchorFromRef(ref)?.leadId ?? null; // identifierPrecedence owns the key format

/** Allocation's directReady: the direct engines are switched on and reachable (both public bases set). */
export function rolloutDirectReady(c: VoiceConfig): boolean {
  return c.valid && c.VOICE_STUDIO_ENABLED && c.VOICE_ROLLOUT_ENABLED && !!c.VOICE_PUBLIC_BASE_URL && !!c.VOICE_WS_BASE_URL;
}

/** The direct engines may dial a lead only with every switch on: the master call switch, the studio and the rollout. */
export function directVoiceEnabled(io: Pick<DirectDepsIo, 'config' | 'voiceCallsEnabled'>): boolean {
  const c = io.config();
  return io.voiceCallsEnabled() && c.valid && c.VOICE_STUDIO_ENABLED && c.VOICE_ROLLOUT_ENABLED;
}

export function leadGatewayDeps(req: LeadDialRequest, io: DirectDepsIo): GatewayDeps {
  const leadPhone = async (): Promise<{ e164: string | null; status: string | null }> => {
    const [l] = await io.select<{ phone: string | null; status: string | null }>('SELECT phone, status FROM leads WHERE id = :id', { id: req.leadId });
    return { e164: l ? io.normalizePhone(l.phone) : null, status: l?.status ?? null };
  };
  return {
    mode: 'direct',
    now: () => new Date(),
    killSwitch: io.killSwitch,
    voiceEnabled: () => directVoiceEnabled(io),
    pathAllowed: (p) => p === req.pathKey && io.pathAllowed(p),
    resolveDestination: async (ref) => {
      if (ref !== req.recipientRef || leadRef(ref) !== req.leadId) return { e164: null, timezone: null };
      return { e164: (await leadPhone()).e164, timezone: LEAD_TIMEZONE };
    },
    exemptionFor: async (e164) => ((await io.staffNumber(e164)) ? 'staff' : null),
    consentFor: async () => {
      const { e164 } = await leadPhone();
      if (!e164) return 'missing';
      const c = await io.consent(req.leadId, e164);
      if (c.reason === 'consent_unreadable') throw Object.assign(new Error('consent unreadable'), { name: 'ConsentUnreadable' });
      return c.allowed ? 'granted' : 'missing';
    },
    suppressedFor: async () => {
      if ((await leadPhone()).status === 'unsubscribed') return true;
      const [r] = await io.select<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM voice_calls WHERE lead_id = :id AND test_mode = FALSE AND state_reason = 'caller_opt_out'", { id: req.leadId });
      return (r?.n ?? 1) > 0; // unreadable count = suppressed
    },
    resolveRoute: async () => {
      const fromNumberRef = io.config().VOICE_ROLLOUT_FROM_NUMBER_REF;
      if (!fromNumberRef) return null;
      return { routeId: req.routeId, profileVersionId: req.versionId, engine: req.engine, fromNumberRef, maxDurationSeconds: 180, caps: { ...LEAD_CAPS } };
    },
    reserve: io.reserve,
    transition: io.transition,
    log: io.log,
  };
}

const TERMINAL_STATE: Record<string, string | undefined> = { refused: 'failed', blocked: 'blocked', unknown: 'dispatch_unknown' };

export function leadDirectDeps(req: LeadDialRequest, io: DirectDepsIo): DirectDispatchDeps {
  return {
    gateway: leadGatewayDeps(req, io),
    loadVersion: async (versionId): Promise<LoadedVersion | null> => {
      const [r] = await io.select<Record<string, unknown> & { id: string; tenant_id: string; profile_id: string; status: string; agent_key: string; brand_slug: string }>(
        'SELECT v.*, p.agent_key, p.brand_slug FROM voice_agent_versions v JOIN voice_agent_profiles p ON p.id = v.profile_id WHERE v.id = :id AND v.tenant_id = :t',
        { id: versionId, t: req.tenantId });
      if (!r) return null;
      const content = { prompt: r.prompt, first_message: r.first_message, disclosure: r.disclosure, kb_refs: r.kb_refs, tool_permissions: r.tool_permissions, engine: r.engine,
        engine_config: r.engine_config, voice_id: r.voice_id, language: r.language, safety_policy: r.safety_policy, max_call_seconds: r.max_call_seconds };
      return { id: r.id, tenantId: r.tenant_id, profileId: r.profile_id, brandSlug: r.brand_slug, status: r.status, agentKey: r.agent_key, content };
    },
    registeredTools: io.registeredTools,
    knowledgeTools: io.knowledgeTools,
    confirm: (claimId) => io.confirm(req.tenantId, claimId),
    releaseClaim: (claimId, reserved) => io.releaseClaim(req.tenantId, claimId, reserved),
    insertCall: async (row) => {
      const created = await io.select<{ id: string }>(
        `INSERT INTO voice_calls (id, tenant_id, route_id, profile_version_id, engine, idempotency_key, recipient_ref, consent_ref, purpose, lead_id, state, test_mode)
         VALUES (:callId, :t, :route, :pv, :engine, :key, :ref, :consent, :purpose, :lead, 'dispatching', FALSE)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id`,
        { callId: row.callId, t: req.tenantId, route: row.routeId, pv: row.versionId, engine: row.engine, key: req.idempotencyKey, ref: req.recipientRef,
          consent: CONSENT_REF, purpose: req.purpose.slice(0, 200), lead: req.leadId });
      return created.length > 0;
    },
    recordOutcome: async (callId, outcome, errorClass) => {
      const state = TERMINAL_STATE[outcome];
      if (!state) return; // accepted: the carrier's webhooks move it on
      await io.exec("UPDATE voice_calls SET state = :state, error_class = :ec, updated_at = NOW() WHERE id = :callId AND state = 'dispatching'",
        { callId, state, ec: errorClass ?? null });
    },
    provider: io.provider,
    log: io.log,
  };
}
