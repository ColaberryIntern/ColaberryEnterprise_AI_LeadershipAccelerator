/**
 * AB3.3: storage for post-call hooks (voice_post_call_hooks) and their deliveries (voice_webhook_deliveries).
 * Hook writes are audited (entity voice_hook, same transaction) and never hold the secret. Delivery claiming
 * uses FOR UPDATE SKIP LOCKED plus a lease, so two sweeps never send the same delivery at the same time.
 * Calls are matched to an agent through voice_calls.profile_version_id (set by test calls, inbound
 * assignment and, when wired, the canary path). Only calls that ended after the hook was created count.
 */
import { randomBytes } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { LEGACY_TENANT_ID } from '../gateway/legacyFacade';
import { TERMINAL_STATES } from '../contracts/schemas';
import { voiceAudit } from '../ops/voiceAudit';
import { LEASE_MINUTES, type DeliveryDeps, type DueDelivery } from './postCallDelivery';

const T = LEGACY_TENANT_ID;
/** Timestamps leave as ISO 8601 UTC, whatever form the driver returns. */
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string | Date).toISOString());
const ENDED = [...TERMINAL_STATES].map((s) => `'${s}'`).join(','); // a fixed, code-owned list, not input

export interface HookRow { id: string; endpoint_url: string; include_transcript: boolean; status: string; updated_at: string }
export interface DeliveryRow { id: string; call_id: string; endpoint_url: string; status: string; attempts: number; last_error_class: string | null; next_attempt_at: string; delivered_at: string | null }

export const postCallHookStore = {
  list: (profileId: string) => sequelize.query<HookRow>(
    'SELECT id, endpoint_url, include_transcript, status, updated_at FROM voice_post_call_hooks WHERE tenant_id = :t AND profile_id = :p ORDER BY created_at', // never signing_secret
    { replacements: { t: T, p: profileId }, type: QueryTypes.SELECT }),

  create: (profileId: string, h: { endpointUrl: string; includeTranscript: boolean }, actor: string) => sequelize.transaction(async (t) => {
    const secret = randomBytes(32).toString('hex');
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO voice_post_call_hooks (tenant_id, profile_id, endpoint_url, include_transcript, signing_secret, created_by)
       VALUES (:t, :p, :u, :i, :s, :a) ON CONFLICT (profile_id, endpoint_url) DO NOTHING RETURNING id`,
      { replacements: { t: T, p: profileId, u: h.endpointUrl, i: h.includeTranscript, s: secret, a: actor }, type: QueryTypes.SELECT, transaction: t });
    if (!rows[0]) return { created: false as const };
    await voiceAudit({ actor, action: 'voice_hook_created', entity: 'voice_hook', id: rows[0].id, newValues: { profileId, host: new URL(h.endpointUrl).hostname, includeTranscript: h.includeTranscript } }, t);
    return { created: true as const, id: rows[0].id, signingSecret: secret };
  }),

  setStatus: (profileId: string, id: string, status: 'active' | 'disabled', actor: string) => sequelize.transaction(async (t) => {
    const rows = await sequelize.query<{ id: string }>('UPDATE voice_post_call_hooks SET status = :s, updated_at = NOW() WHERE tenant_id = :t AND profile_id = :p AND id = :id RETURNING id',
      { replacements: { t: T, p: profileId, id, s: status }, type: QueryTypes.SELECT, transaction: t });
    if (rows.length !== 1) return false;
    await voiceAudit({ actor, action: status === 'disabled' ? 'voice_hook_disabled' : 'voice_hook_enabled', entity: 'voice_hook', id }, t);
    return true;
  }),

  deliveries: (profileId: string) => sequelize.query<DeliveryRow>(
    `SELECT d.id, d.call_id, h.endpoint_url, d.status, d.attempts, d.last_error_class, d.next_attempt_at, d.delivered_at
       FROM voice_webhook_deliveries d JOIN voice_post_call_hooks h ON h.id = d.hook_id
      WHERE h.tenant_id = :t AND h.profile_id = :p ORDER BY d.created_at DESC LIMIT 50`, { replacements: { t: T, p: profileId }, type: QueryTypes.SELECT }),

  /** The dead letter's way back: a dead delivery of this agent goes back to pending, attempts reset. */
  requeue: (profileId: string, id: string, actor: string) => sequelize.transaction(async (t) => {
    const rows = await sequelize.query<{ id: string }>(
      `UPDATE voice_webhook_deliveries d SET status = 'pending', attempts = 0, next_attempt_at = NOW(), updated_at = NOW()
         FROM voice_post_call_hooks h WHERE h.id = d.hook_id AND h.profile_id = :p AND h.tenant_id = :t AND d.id = :id AND d.status = 'dead' RETURNING d.id`,
      { replacements: { t: T, p: profileId, id }, type: QueryTypes.SELECT, transaction: t });
    if (rows.length !== 1) return false;
    await voiceAudit({ actor, action: 'voice_hook_delivery_requeued', entity: 'voice_hook', id }, t);
    return true;
  }),
};

/** The sweep's storage half of DeliveryDeps. */
export const productionDeliveryStore: Pick<DeliveryDeps, 'enqueue' | 'claimDue' | 'markDelivered' | 'markFailed'> = {
  enqueue: async () => (await sequelize.query<{ id: string }>(
    `INSERT INTO voice_webhook_deliveries (tenant_id, hook_id, call_id)
     SELECT h.tenant_id, h.id, c.id FROM voice_calls c
       JOIN voice_agent_versions v ON v.id = c.profile_version_id
       JOIN voice_post_call_hooks h ON h.profile_id = v.profile_id AND h.status = 'active'
      WHERE c.state IN (${ENDED}) AND COALESCE(c.ended_at, c.updated_at) > NOW() - INTERVAL '24 hours' AND COALESCE(c.ended_at, c.updated_at) >= h.created_at
     ON CONFLICT (hook_id, call_id) DO NOTHING RETURNING id`, { type: QueryTypes.SELECT })).length,

  claimDue: async (limit) => {
    const claimed = await sequelize.query<{ id: string }>(
      `WITH due AS (SELECT d.id FROM voice_webhook_deliveries d JOIN voice_post_call_hooks h ON h.id = d.hook_id
                     WHERE d.status = 'pending' AND d.next_attempt_at <= NOW() AND h.status = 'active' ORDER BY d.next_attempt_at LIMIT :limit FOR UPDATE OF d SKIP LOCKED)
       UPDATE voice_webhook_deliveries d SET next_attempt_at = NOW() + (:lease || ' minutes')::interval, updated_at = NOW() FROM due WHERE d.id = due.id RETURNING d.id`,
      { replacements: { limit, lease: String(LEASE_MINUTES) }, type: QueryTypes.SELECT });
    if (claimed.length === 0) return [];
    const rows = await sequelize.query<Record<string, unknown>>(
      `SELECT d.id, d.attempts, d.hook_id, h.endpoint_url, h.signing_secret, h.include_transcript,
              c.id AS call_id, p.agent_key, v.version, c.direction, c.state, c.test_mode, c.duration_seconds, c.created_at, c.ended_at,
              l.provider_response->>'transcript' AS transcript
         FROM voice_webhook_deliveries d JOIN voice_post_call_hooks h ON h.id = d.hook_id JOIN voice_calls c ON c.id = d.call_id
         LEFT JOIN voice_agent_versions v ON v.id = c.profile_version_id LEFT JOIN voice_agent_profiles p ON p.id = h.profile_id
         LEFT JOIN communication_logs l ON l.id = c.communication_log_id
        WHERE d.id IN (:ids)`, { replacements: { ids: claimed.map((c) => c.id) }, type: QueryTypes.SELECT });
    return rows.map((r): DueDelivery => ({
      id: r.id as string, attempts: r.attempts as number, hook_id: r.hook_id as string, endpoint_url: r.endpoint_url as string, signing_secret: r.signing_secret as string,
      include_transcript: r.include_transcript as boolean, transcript: (r.transcript as string | null) ?? null,
      call: { id: r.call_id as string, agent_key: r.agent_key as string, version: (r.version as number | null) ?? null, direction: r.direction as string, state: r.state as string,
        test_mode: r.test_mode as boolean, duration_seconds: (r.duration_seconds as number | null) ?? null, created_at: iso(r.created_at) as string, ended_at: iso(r.ended_at) },
    }));
  },

  markDelivered: async (id) => {
    await sequelize.query("UPDATE voice_webhook_deliveries SET status = 'delivered', attempts = attempts + 1, delivered_at = NOW(), updated_at = NOW() WHERE id = :id AND status = 'pending'", { replacements: { id } });
  },

  markFailed: async (id, attempts, outcome, errorClass) => {
    await sequelize.query(
      `UPDATE voice_webhook_deliveries SET attempts = :a, status = :s, next_attempt_at = COALESCE(:n, next_attempt_at), last_error_class = :e, updated_at = NOW()
        WHERE id = :id AND status = 'pending'`,
      { replacements: { id, a: attempts, s: outcome.status, n: outcome.status === 'pending' ? outcome.nextAttemptAt : null, e: errorClass.slice(0, 80) } });
  },
};

/** The sweep entry point: enqueue, then send what is due, through the allowlisted signed sender. */
export async function runProductionPostCallHooks(log: (line: Record<string, unknown>) => void): Promise<void> {
  /* eslint-disable @typescript-eslint/no-var-requires -- lazy: config, transport and redaction load only when hooks run */
  const { runPostCallHooks } = require('./postCallDelivery') as typeof import('./postCallDelivery');
  const E = require('./safeEgress') as typeof import('./safeEgress');
  const H = require('./httpsTransport') as typeof import('./httpsTransport');
  const { redactTranscript } = require('../studio/transcriptRedact') as typeof import('../studio/transcriptRedact');
  const c = (require('../voiceConfig') as typeof import('../voiceConfig')).loadVoiceConfig();
  const r = await runPostCallHooks({
    ...productionDeliveryStore,
    send: (url, payload, secret) => E.sendSigned(url, payload, secret, { allow: E.allowedHosts(c.VOICE_WEBHOOK_ALLOWED_HOSTS), transport: H.httpsTransport, resolve: H.resolveAll, now: Date.now, timeoutMs: 8000 }),
    redact: redactTranscript, now: () => new Date(), log,
  });
  if (r.enqueued || r.delivered || r.failed || r.dead) log({ level: 'info', service: 'voice-studio', event: 'voice_post_call_hooks', outcome: r.dead || r.failed ? 'partial' : 'success', ...r });
}
