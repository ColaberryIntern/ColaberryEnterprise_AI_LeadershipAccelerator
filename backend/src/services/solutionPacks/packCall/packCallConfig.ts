import { loadVoiceConfig, type VoiceConfig } from '../../voice/voiceConfig';
import { verifyServiceSid } from './packCallVerify';

/**
 * "Call me now" on the Solution Pack demo (SP1.10): the switches and every limit, as named constants. All limits are
 * enforced server side (packCallStore.ts under one lock, plus the Voice Gateway's own reservation caps).
 */
export const CODE_TTL_MINUTES = 10;
export const CODES_PER_SESSION_HOUR = 3;
export const CODES_PER_IP_HOUR = 5;
export const CODES_PER_NUMBER_HOUR = 3;
export const MAX_WRONG_CODES = 5;
export const CALLS_PER_SESSION = 1;
export const CALLS_PER_NUMBER_24H = 2;
export const CALLS_PER_IP_DAY = 3;
export const DEFAULT_DAILY_CAP = 20;
/** A row still 'dialing' this long after it was created is over (the call is capped at 3 minutes): the sweep ends it. */
export const DIALING_STALE_MINUTES = 15;

/** Own tenant for voice_calls and the reservations, distinct from the Career Prep mock's. */
export const PACK_CALL_TENANT_ID = '00000000-0000-4000-8000-0000000005c1';
export const PACK_CALL_PATH = 'solution_pack_demo_call';
export const PACK_CALL_PURPOSE = 'solution_pack_demo_call';
/** recipientRef prefix: an opaque row number, never the phone number (the gateway contract refuses digit runs). */
export const REF_PREFIX = 'solution-pack-call:';

export interface PackCallConfig { enabled: boolean; dailyCap: number; verifyServiceSid: string | null; voice: VoiceConfig }

const truthy = (v: string | undefined): boolean => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());

export function dailyCap(raw: string | undefined): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 1000 ? n : DEFAULT_DAILY_CAP;
}

export function loadPackCallConfig(env: Record<string, string | undefined> = process.env, voice: VoiceConfig = loadVoiceConfig()): PackCallConfig {
  return { enabled: truthy(env.SOLUTION_PACK_CALLS_ENABLED), dailyCap: dailyCap(env.SOLUTION_PACK_CALL_DAILY_CAP), verifyServiceSid: verifyServiceSid(env.TWILIO_VERIFY_SERVICE_SID), voice };
}

/** On only when our switch is on, Voice Studio can dial (valid config, VOICE_STUDIO_ENABLED) and Verify is configured. */
export const callsAvailable = (c: PackCallConfig): boolean => c.enabled && c.voice.valid && c.voice.VOICE_STUDIO_ENABLED && Boolean(c.verifyServiceSid);
