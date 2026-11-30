/**
 * Voice AI Studio configuration (VS1.7): one Zod-validated read of every VOICE_* setting.
 *
 * Contract: loadVoiceConfig NEVER throws. Invalid or incomplete voice settings make Voice Studio
 * DISABLED (with the issues logged), so a typo in an optional engine's config can never crash the
 * server or change unrelated behavior (directive section 10). With every VOICE_* variable unset, the
 * result is exactly today's behavior: studio off, gateway off, legacy Synthflow engine, tests off.
 *
 * Live-test limits are clamped to the directive's ceilings (3 attempts, 180 s, 5 USD per run): a
 * higher value in the environment is a validation error, not a silent raise.
 *
 * Secrets and the test number are never returned by redactedVoiceConfig(); it reports "set"/"unset".
 */
import { z } from 'zod';

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const e164 = z.string().regex(/^\+[1-9]\d{6,14}$/, 'must be E.164, e.g. +1 then 10 digits');
const httpsUrl = z.string().url().refine((u) => u.startsWith('https://'), 'must be https');
const wssUrl = z.string().url().refine((u) => u.startsWith('wss://'), 'must be wss');

export const TEST_LIMITS = { maxAttempts: 3, maxDurationSeconds: 180, budgetUsd: 5 } as const;

const RawVoiceEnvSchema = z.object({
  VOICE_STUDIO_ENABLED: bool,
  /** VS3.3: shows the /admin/voice-studio console and its admin APIs. Places no calls by itself; dialing stays behind VOICE_STUDIO_ENABLED / VOICE_TEST_ENABLED. */
  VOICE_STUDIO_UI_ENABLED: bool,
  VOICE_GATEWAY_LEGACY_ENABLED: bool,
  VOICE_ENGINE_DEFAULT: z.enum(['synthflow_legacy', 'conversation_relay', 'openai_realtime']).default('synthflow_legacy'),
  VOICE_TEST_ENABLED: bool,
  VOICE_TEST_ALLOWED_NUMBER: e164.optional(),
  VOICE_TEST_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(TEST_LIMITS.maxAttempts).default(TEST_LIMITS.maxAttempts),
  VOICE_TEST_MAX_DURATION_SECONDS: z.coerce.number().int().min(10).max(TEST_LIMITS.maxDurationSeconds).default(TEST_LIMITS.maxDurationSeconds),
  VOICE_TEST_BUDGET_USD: z.coerce.number().positive().max(TEST_LIMITS.budgetUsd).default(TEST_LIMITS.budgetUsd),
  VOICE_PUBLIC_BASE_URL: httpsUrl.optional(),
  VOICE_WS_BASE_URL: wssUrl.optional(),
  VOICE_DESTINATION_HASH_KEY: z.string().min(16).optional(),
  /** VS3.2: the teammate line a call is handed to (server env only; never logged or returned). Unset = no transfers, callers get the safe fallback. */
  VOICE_TRANSFER_NUMBER: e164.optional(),
  /**
   * Agent Builder R3 (Ali, 2026-11-29): the ONLY hosts custom webhook tools and post-call webhooks may reach,
   * comma-separated exact host names (no scheme, port or path). Unset = no webhook is ever sent.
   */
  VOICE_WEBHOOK_ALLOWED_HOSTS: z.string().regex(/^[a-z0-9.-]+(,[a-z0-9.-]+)*$/i, 'comma-separated host names').optional(),
  /**
   * AB3.4 (Ali, 2026-11-30): the TwiML App a console browser test call connects through (its Voice URL is our
   * signed /api/webhook/voice/twilio/browser route). Not a secret. Unset = browser test calls do not exist.
   */
  VOICE_BROWSER_CALL_APP_SID: z.string().regex(/^AP[0-9a-f]{32}$/i, 'a TwiML App SID (AP...)').optional(),
  /** Engine A's model provider. OpenAI by owner decision 2026-11-28 (one key for both engines); 'anthropic' keeps the Claude path. */
  VOICE_ENGINE_A_PROVIDER: z.enum(['openai', 'anthropic']).default('openai'),
  /** Engine A's model. Unset = the provider default (ENGINE_A_DEFAULT_MODEL). Must belong to the provider. */
  VOICE_ENGINE_A_MODEL: z.string().regex(/^(claude|gpt|o\d)[a-z0-9.-]*$/).optional(),
  /** ElevenLabs voice for ConversationRelay ([VoiceID] or [VoiceID]-[model]...). Unset = Twilio's documented default for the language. */
  VOICE_RELAY_VOICE: z.string().regex(/^[A-Za-z0-9]{10,40}(-[A-Za-z0-9_.]+)*$/).optional(),
  /** Engine B's OpenAI Realtime model (VS2.4), per the Realtime guide read 2026-11-24. */
  VOICE_ENGINE_B_MODEL: z.string().regex(/^gpt-[a-z0-9.-]+$/).default('gpt-realtime-2.1'),
  /** Engine B's built-in voice name (alloy, marin, cedar, ...). Unset = the API default. */
  VOICE_REALTIME_VOICE: z.string().regex(/^[a-z]{2,20}$/).optional(),
  /**
   * Outbound answering-machine detection (Twilio async AMD; the call connects without waiting for it).
   * off = not requested; record = requested and stored on the call, nothing else happens (default: a
   * misread human must never be hung up on before the owner has seen real detection rates);
   * hangup = a machine answer ends the call. Leaving a voicemail message is not built yet.
   */
  VOICE_MACHINE_DETECTION: z.enum(['off', 'record', 'hangup']).default('record'),
  /**
   * Career Prep phone mock interview (beta): a pilot student asks to be called and interviewed by Engine A.
   * Dials real students, so it also needs VOICE_STUDIO_ENABLED. Off by default.
   */
  VOICE_CAREER_PREP_MOCK_ENABLED: bool,
  /** At most this many phone mock interviews across all students per day (the spend cap). */
  VOICE_CAREER_PREP_MOCK_DAILY_CAP: z.coerce.number().int().min(1).max(100).default(20),
  /**
   * VS4.6 (Ali, 2026-11-30, option A): real outbound calls on the paths in VOICE_ROLLOUT_PATHS go through the
   * rollout allocator (voice_routes). On those paths a call NEVER reaches Synthflow: it goes to the direct engine
   * for an approved-list canary lead, or it is skipped (rollout/rolloutDial.ts). Off by default; off = no change.
   */
  VOICE_ROLLOUT_ENABLED: bool,
  /** Comma-separated call path keys under the rollout allocator, e.g. "agent-tool". Unset = no path. */
  VOICE_ROLLOUT_PATHS: z.string().regex(/^[a-z0-9_-]+(,[a-z0-9_-]+)*$/, 'comma-separated path keys').optional(),
  /** The voice_numbers.number_ref rollout calls are placed from (a reference, never the number). Unset = no rollout call is dialed. */
  VOICE_ROLLOUT_FROM_NUMBER_REF: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/, 'a number reference').optional(),
}).superRefine((v, ctx) => {
  if (v.VOICE_ENGINE_A_MODEL && v.VOICE_ENGINE_A_MODEL.startsWith('claude') !== (v.VOICE_ENGINE_A_PROVIDER === 'anthropic')) {
    ctx.addIssue({ code: 'custom', path: ['VOICE_ENGINE_A_MODEL'], message: `not a ${v.VOICE_ENGINE_A_PROVIDER} model` });
  }
  if (v.VOICE_TEST_ENABLED && !v.VOICE_TEST_ALLOWED_NUMBER) {
    ctx.addIssue({ code: 'custom', path: ['VOICE_TEST_ALLOWED_NUMBER'], message: 'required when VOICE_TEST_ENABLED=true' });
  }
  if (v.VOICE_STUDIO_ENABLED && v.VOICE_ENGINE_DEFAULT !== 'synthflow_legacy' && (!v.VOICE_PUBLIC_BASE_URL || !v.VOICE_WS_BASE_URL)) {
    ctx.addIssue({ code: 'custom', path: ['VOICE_WS_BASE_URL'], message: 'a direct engine needs VOICE_PUBLIC_BASE_URL (https) and VOICE_WS_BASE_URL (wss)' });
  }
});

export type VoiceConfig = z.infer<typeof RawVoiceEnvSchema> & {
  valid: boolean; issues: string[];
  /**
   * VS4.6: the paths the environment ASKS to put under the rollout allocator, read even when the config is invalid.
   * An invalid config turns every switch off; for these paths "off" would mean "back to Synthflow for anyone",
   * so rolloutDial skips their calls instead (fail closed). Empty when VOICE_ROLLOUT_ENABLED is unset or "false";
   * [ALL_PATHS] when the path list is missing or malformed.
   */
  rolloutRequestedPaths: string[];
};

const PATH_KEY = /^[a-z0-9_-]+$/;
function requestedRolloutPaths(picked: Record<string, string | undefined>): string[] {
  // Any value other than an explicit "false" counts as ON here ("TRUE", "1", a typo): a malformed switch must
  // not quietly mean "governed paths go back to Synthflow". The schema still rejects it, so the config is
  // invalid and rolloutDial skips those calls with rollout_config_invalid.
  const raw = String(picked.VOICE_ROLLOUT_ENABLED ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'false') return [];
  // A missing, empty or malformed path list ("agent tool", "agent-tool;cpn") cannot say WHICH path is governed,
  // so it governs every path: all outbound AI calls are skipped until it is fixed (fail closed).
  const listed = String(picked.VOICE_ROLLOUT_PATHS ?? '').split(',').map((p) => p.trim());
  if (!listed.length || listed.some((p) => !PATH_KEY.test(p))) return [ALL_PATHS];
  return listed;
}

/** VS4.6: in rolloutRequestedPaths, "every path" (the path list could not be read). */
export const ALL_PATHS = '*';

/** The safe, all-off configuration (today's behavior). */
function safeDefaults(): z.infer<typeof RawVoiceEnvSchema> {
  return RawVoiceEnvSchema.parse({});
}

/** Pure: read VOICE_* from an env object. Never throws. */
export function loadVoiceConfig(env: Record<string, string | undefined> = process.env): VoiceConfig {
  const picked = Object.fromEntries(Object.entries(env).filter(([k, v]) => k.startsWith('VOICE_') && v !== undefined && v !== ''));
  const r = RawVoiceEnvSchema.safeParse(picked);
  const rolloutRequestedPaths = requestedRolloutPaths(picked);
  if (r.success) return { ...r.data, valid: true, issues: [], rolloutRequestedPaths };
  // Fail SAFE: every switch off, legacy engine, tests off. The issues say why.
  return { ...safeDefaults(), valid: false, issues: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`), rolloutRequestedPaths };
}

/** For logs and the preflight report: never the test number, never a secret. */
export function redactedVoiceConfig(c: VoiceConfig): Record<string, unknown> {
  return {
    valid: c.valid, issues: c.issues,
    studioEnabled: c.VOICE_STUDIO_ENABLED, studioUiEnabled: c.VOICE_STUDIO_UI_ENABLED, gatewayLegacyEnabled: c.VOICE_GATEWAY_LEGACY_ENABLED, engineDefault: c.VOICE_ENGINE_DEFAULT,
    testEnabled: c.VOICE_TEST_ENABLED, testAllowedNumber: c.VOICE_TEST_ALLOWED_NUMBER ? 'set' : 'unset',
    testMaxAttempts: c.VOICE_TEST_MAX_ATTEMPTS, testMaxDurationSeconds: c.VOICE_TEST_MAX_DURATION_SECONDS, testBudgetUsd: c.VOICE_TEST_BUDGET_USD,
    publicBaseUrl: c.VOICE_PUBLIC_BASE_URL ? 'set' : 'unset', wsBaseUrl: c.VOICE_WS_BASE_URL ? 'set' : 'unset',
    destinationHashKey: c.VOICE_DESTINATION_HASH_KEY ? 'set' : 'unset (derived from JWT_SECRET)',
    transferNumber: c.VOICE_TRANSFER_NUMBER ? 'set' : 'unset',
    webhookAllowedHosts: c.VOICE_WEBHOOK_ALLOWED_HOSTS ? c.VOICE_WEBHOOK_ALLOWED_HOSTS.split(',').length : 0,
    browserCallApp: c.VOICE_BROWSER_CALL_APP_SID ? 'set' : 'unset',
    engineAProvider: c.VOICE_ENGINE_A_PROVIDER, engineAModel: engineAModel(c), relayVoice: c.VOICE_RELAY_VOICE ? 'set' : 'default',
    engineBModel: c.VOICE_ENGINE_B_MODEL, realtimeVoice: c.VOICE_REALTIME_VOICE ?? 'default',
    machineDetection: c.VOICE_MACHINE_DETECTION,
    careerPrepMockEnabled: c.VOICE_CAREER_PREP_MOCK_ENABLED, careerPrepMockDailyCap: c.VOICE_CAREER_PREP_MOCK_DAILY_CAP,
    rolloutEnabled: c.VOICE_ROLLOUT_ENABLED, rolloutPaths: c.rolloutRequestedPaths, rolloutFromNumberRef: c.VOICE_ROLLOUT_FROM_NUMBER_REF ?? 'unset',
  };
}

/** Boot-time report. Never throws; an invalid config is logged as a warning and treated as all-off. */
export function logVoiceConfigAtBoot(env: Record<string, string | undefined> = process.env): VoiceConfig {
  let c: VoiceConfig;
  try { c = loadVoiceConfig(env); } catch { c = { ...safeDefaults(), valid: false, issues: ['voice config could not be read'], rolloutRequestedPaths: [] }; }
  const line = { level: c.valid ? 'info' : 'warn', service: 'voice-studio', event: 'voice_config_loaded', outcome: c.valid ? 'success' : 'failure',
    error_class: c.valid ? undefined : 'VoiceConfigInvalid', context: redactedVoiceConfig(c) };
  (c.valid ? console.log : console.warn)(JSON.stringify(line));
  return c;
}

/** Engine A's model when none is set: the repository's established OpenAI chat model, or the Claude default. */
export const ENGINE_A_DEFAULT_MODEL = { openai: 'gpt-4o', anthropic: 'claude-opus-5-5' } as const;
export const engineAModel = (c: { VOICE_ENGINE_A_PROVIDER: 'openai' | 'anthropic'; VOICE_ENGINE_A_MODEL?: string }): string => c.VOICE_ENGINE_A_MODEL ?? ENGINE_A_DEFAULT_MODEL[c.VOICE_ENGINE_A_PROVIDER];
/** The key Engine A needs for its provider. */
export const engineAKeyName = (provider: 'openai' | 'anthropic'): 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY' => (provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY');
