/**
 * AB3.4: the database side of a console browser test call, and its production wiring. A browser test is an
 * ordinary test row in voice_calls (tenant TEST_TENANT_ID, test_mode, purpose 'test:browser',
 * recipient_ref 'browser:console'), so the Test Lab's attempt cap, in-flight check and budget count it, the
 * Call Explorer lists it, and the engine writes its turns and meter rows like any other call.
 * Every write is guarded by the row's state, so a retry or a second webhook can never change a finished call.
 */
import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { isKillSwitchActiveStrict } from '../../launchSafety';
import { loadTwilioCredentials } from '../twilio/twilioCredentials';
import { hangupThroughCarrier } from '../gateway/directEngineProvider';
import { scheduleHangup as scheduleHangupWith } from './browserHangup';
import { BROWSER_PURPOSE, BROWSER_RECIPIENT_REF, type BrowserCallDeps } from './browserCallService';
import { productionTestLabDeps, TEST_TENANT_ID } from './testLabService';

const T = TEST_TENANT_ID;

export async function insertBrowserCall(r: { callId: string; engine: string; idempotencyKey: string; profileVersionId: string }): Promise<void> {
  await sequelize.query(
    `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, consent_ref, purpose, state, test_mode, profile_version_id)
     VALUES (:callId, :t, :engine, :key, :rr, 'owner-authorization-ab3-4', :purpose, 'dispatching', TRUE, :pv)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
    { replacements: { callId: r.callId, t: T, engine: r.engine, key: r.idempotencyKey, rr: BROWSER_RECIPIENT_REF, purpose: BROWSER_PURPOSE, pv: r.profileVersionId } });
}

/** A browser test row still waiting for its browser to connect, and its time limit (version limit, capped by the test limit). */
export async function browserWaiting(callId: string, testMaxSeconds?: number): Promise<{ engine: string; maxSeconds: number } | null> {
  const [r] = await sequelize.query<{ engine: string; max_call_seconds: number | null }>(
    `SELECT c.engine, v.max_call_seconds FROM voice_calls c LEFT JOIN voice_agent_versions v ON v.id = c.profile_version_id
      WHERE c.id = :callId AND c.tenant_id = :t AND c.test_mode = TRUE AND c.purpose = :purpose AND c.state = 'dispatching' AND c.provider_call_id IS NULL`,
    { replacements: { callId, t: T, purpose: BROWSER_PURPOSE }, type: QueryTypes.SELECT });
  if (!r) return null;
  const cap = testMaxSeconds ?? (await import('../voiceConfig')).loadVoiceConfig().VOICE_TEST_MAX_DURATION_SECONDS;
  return { engine: r.engine, maxSeconds: Math.min(r.max_call_seconds ?? cap, cap) };
}

/** Bind Twilio's CallSid once. False when the row already has a different one (or is not a waiting browser test). */
export async function bindCallSid(callId: string, callSid: string): Promise<boolean> {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE voice_calls SET provider_call_id = :sid, updated_at = NOW()
      WHERE id = :callId AND tenant_id = :t AND purpose = :purpose AND (provider_call_id IS NULL OR provider_call_id = :sid) RETURNING id`,
    { replacements: { callId, sid: callSid, t: T, purpose: BROWSER_PURPOSE }, type: QueryTypes.SELECT });
  return rows.length === 1;
}

export async function browserCallForSid(callSid: string): Promise<string | null> {
  if (!/^CA[0-9a-f]{32}$/i.test(callSid)) return null;
  const [r] = await sequelize.query<{ id: string }>(
    'SELECT id FROM voice_calls WHERE provider_call_id = :sid AND tenant_id = :t AND purpose = :purpose AND test_mode = TRUE',
    { replacements: { sid: callSid, t: T, purpose: BROWSER_PURPOSE }, type: QueryTypes.SELECT });
  return r?.id ?? null;
}

/** Browser tests in the last 24 hours, except ones whose browser never connected (no call happened). */
export async function countBrowserTests24h(): Promise<number> {
  const [r] = await sequelize.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM voice_calls WHERE tenant_id = :t AND purpose = :purpose AND created_at > NOW() - INTERVAL '24 hours'
       AND NOT (state = 'canceled' AND state_reason = 'browser_not_connected')`,
    { replacements: { t: T, purpose: BROWSER_PURPOSE }, type: QueryTypes.SELECT });
  return r ? r.n : Number.MAX_SAFE_INTEGER; // no row back: refuse (fail closed)
}

/** The console gave up before the browser connected: dispatching -> canceled. Never touches a connected call. */
export async function cancelIfWaiting(callId: string): Promise<boolean> {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE voice_calls SET state = 'canceled', state_reason = 'browser_not_connected', updated_at = NOW()
      WHERE id = :callId AND tenant_id = :t AND purpose = :purpose AND state = 'dispatching' AND provider_call_id IS NULL RETURNING id`,
    { replacements: { callId, t: T, purpose: BROWSER_PURPOSE }, type: QueryTypes.SELECT });
  return rows.length === 1;
}

/** The time limit, wired to Twilio (browserHangup.ts holds the timer logic). */
export const scheduleHangup = (callSid: string, seconds: number, callId: string, log: (l: Record<string, unknown>) => void): void =>
  scheduleHangupWith(callSid, seconds, callId, log, hangupThroughCarrier);

export function productionBrowserCallDeps(): BrowserCallDeps {
  const lab = productionTestLabDeps();
  return {
    config: lab.config, withLock: lab.withLock, countAttempts: lab.countAttempts, countInFlight: lab.countInFlight,
    loadVersion: lab.loadVersion, registeredTools: lab.registeredTools, knowledgeTools: lab.knowledgeTools, customTools: lab.customTools,
    pin: lab.pin, unpin: lab.unpin, log: lab.log, ci: lab.ci,
    killSwitch: isKillSwitchActiveStrict,
    credentials: () => { const c = loadTwilioCredentials(); return c.ok ? { accountSid: c.creds.accountSid, apiKeySid: c.creds.apiKeySid, apiKeySecret: c.creds.apiKeySecret } : null; },
    insertBrowserCall, cancelIfWaiting, countBrowserTests24h,
    newCallId: () => randomUUID(),
    now: () => Date.now(),
  };
}
