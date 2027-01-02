import { loadTwilioCredentials, type TwilioCredentials } from '../../voice/twilio/twilioCredentials';

/**
 * Twilio Verify for the Solution Pack "Call me now" demo (SP1.10): text a 6-digit code to the visitor's number, then
 * check the code they type. Ali chose verification by texted code (decision of record on the ticket).
 *
 * Auth is the same API key pair the Twilio carrier uses (twilioCredentials.ts: TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID,
 * TWILIO_API_KEY_SECRET); Verify accepts an API key as Basic auth. The service is TWILIO_VERIFY_SERVICE_SID (VA...).
 * Global fetch, no new dependency.
 *
 * Failure-first:
 *  - every request aborts after TIMEOUT_MS (TimeoutError); NO retry: a second send could text a second code, and the
 *    visitor can press the button again (the per-session and per-number code limits bound that);
 *  - network error or 5xx -> VerifyUnavailable; any other non-2xx -> VerifyRejected; a check whose JSON status is not
 *    exactly 'approved' -> VerifyRejected (a wrong code is 200 with status 'pending');
 *  - missing service SID or credentials -> ConfigMissing, before any request.
 * The number and the code are never logged, and Twilio's response body is never returned (its text can echo a number):
 * callers get only the typed result below.
 */
export const VERIFY_BASE = 'https://verify.twilio.com/v2/Services';
export const TIMEOUT_MS = 10_000;
const SERVICE_SID = /^VA[0-9a-f]{32}$/i;

export type VerifyErrorClass = 'VerifyUnavailable' | 'VerifyRejected' | 'TimeoutError' | 'ConfigMissing';
export type VerifyResult = { ok: true } | { ok: false; errorClass: VerifyErrorClass };

export interface VerifyDeps {
  serviceSid: string | null;
  creds: TwilioCredentials | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}

/** The Verify service SID from the environment, or null when unset or not VA-shaped. */
export function verifyServiceSid(raw: string | undefined = process.env.TWILIO_VERIFY_SERVICE_SID): string | null {
  const v = (raw ?? '').trim();
  return SERVICE_SID.test(v) ? v : null;
}

export function defaultVerifyDeps(env: Record<string, string | undefined> = process.env): VerifyDeps {
  const c = loadTwilioCredentials(env);
  return { serviceSid: verifyServiceSid(env.TWILIO_VERIFY_SERVICE_SID), creds: c.ok ? c.creds : null, fetchImpl: fetch, timeoutMs: TIMEOUT_MS };
}

async function post(d: VerifyDeps, what: 'Verifications' | 'VerificationCheck', form: URLSearchParams): Promise<{ ok: true; json: Record<string, unknown> | null } | { ok: false; errorClass: VerifyErrorClass }> {
  if (!d.serviceSid || !d.creds) return { ok: false, errorClass: 'ConfigMissing' };
  const auth = 'Basic ' + Buffer.from(`${d.creds.apiKeySid}:${d.creds.apiKeySecret}`).toString('base64');
  let res: Response;
  try {
    res = await d.fetchImpl(`${VERIFY_BASE}/${d.serviceSid}/${what}`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(d.timeoutMs),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    return { ok: false, errorClass: name === 'TimeoutError' || name === 'AbortError' ? 'TimeoutError' : 'VerifyUnavailable' };
  }
  if (res.status >= 500) return { ok: false, errorClass: 'VerifyUnavailable' };
  if (res.status < 200 || res.status >= 300) return { ok: false, errorClass: 'VerifyRejected' };
  try {
    const v: unknown = await res.json();
    return { ok: true, json: v && typeof v === 'object' ? (v as Record<string, unknown>) : null };
  } catch {
    return { ok: true, json: null }; // a 2xx without JSON: the start counts as sent, the check below needs 'approved'
  }
}

/** Text a code to an E.164 number. */
export async function startVerification(e164: string, d: VerifyDeps = defaultVerifyDeps()): Promise<VerifyResult> {
  const r = await post(d, 'Verifications', new URLSearchParams({ To: e164, Channel: 'sms' }));
  return r.ok ? { ok: true } : r;
}

/** Check a code; approved only when Twilio answers status 'approved'. */
export async function checkVerification(e164: string, code: string, d: VerifyDeps = defaultVerifyDeps()): Promise<VerifyResult> {
  const r = await post(d, 'VerificationCheck', new URLSearchParams({ To: e164, Code: code }));
  if (!r.ok) return r;
  return r.json?.status === 'approved' ? { ok: true } : { ok: false, errorClass: 'VerifyRejected' };
}
