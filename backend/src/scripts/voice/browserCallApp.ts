/**
 * voice:browser-app (AB3.4; Ali approved Claude creating it, 2026-11-30): make sure the ONE TwiML App that console
 * browser test calls connect through exists at Twilio with our two signed webhooks:
 *   Voice URL        <VOICE_PUBLIC_BASE_URL>/api/webhook/voice/twilio/browser         (POST)
 *   Status Callback  <VOICE_PUBLIC_BASE_URL>/api/webhook/voice/twilio/browser-status  (POST)
 * It creates no number, routes no number and changes nothing else on the account.
 *
 *   node dist/scripts/voice/browserCallApp.js            dry run (default): reads, reports what it would do
 *   node dist/scripts/voice/browserCallApp.js --apply    create it, or fix its URLs if they drifted
 *
 * Idempotent: the app is found by its exact name; a second run with nothing to change changes nothing. Prints the
 * app SID (not a secret) for VOICE_BROWSER_CALL_APP_SID. Undo: delete the app in Twilio (Voice > TwiML Apps) and
 * unset VOICE_BROWSER_CALL_APP_SID; browser test calls then simply do not exist.
 * Every request has a 15 s timeout and no retry; a failure exits 1 with the HTTP status and Twilio's error code only.
 * Exit: 0 ok, 2 refused (configuration missing), 1 error.
 */
import { BROWSER_ANSWER_PATH, BROWSER_STATUS_PATH } from '../../controllers/voiceBrowserWebhookController';

export const APP_NAME = 'Colaberry Voice Studio browser test calls';
const API = 'https://api.twilio.com/2010-04-01';

export interface AppCreds { accountSid: string; apiKeySid: string; apiKeySecret: string }
export interface BrowserAppDeps { creds: AppCreds | null; publicBaseUrl: string | undefined; fetchImpl: typeof fetch; timeoutMs?: number }
interface TwilioApp { sid: string; friendly_name: string; voice_url: string | null; voice_method: string; status_callback: string | null; status_callback_method: string }

export function wantedApp(base: string): Record<string, string> {
  return {
    FriendlyName: APP_NAME,
    VoiceUrl: new URL(BROWSER_ANSWER_PATH, base).toString(), VoiceMethod: 'POST',
    StatusCallback: new URL(BROWSER_STATUS_PATH, base).toString(), StatusCallbackMethod: 'POST',
  };
}

/** What differs between the app at Twilio and the one we want (empty = nothing to do). Pure. */
export function drift(have: TwilioApp, want: Record<string, string>): string[] {
  const pairs: Array<[string, string | null]> = [['VoiceUrl', have.voice_url], ['VoiceMethod', have.voice_method], ['StatusCallback', have.status_callback], ['StatusCallbackMethod', have.status_callback_method]];
  return pairs.filter(([k, v]) => (v ?? '') !== want[k]).map(([k]) => k);
}

async function call(d: BrowserAppDeps, method: 'GET' | 'POST', path: string, form?: Record<string, string>): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? 15_000);
  try {
    const auth = `Basic ${Buffer.from(`${d.creds!.apiKeySid}:${d.creds!.apiKeySecret}`).toString('base64')}`;
    const r = await d.fetchImpl(`${API}/Accounts/${d.creds!.accountSid}${path}`, {
      method, signal: ctl.signal,
      headers: { Authorization: auth, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Twilio ${r.status}`), { name: r.status === 401 || r.status === 403 ? 'AuthError' : r.status === 429 ? 'RateLimitError' : 'UpstreamStatus', status: r.status, code: (body as { code?: number }).code ?? null });
    return body;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw Object.assign(new Error('no response from Twilio'), { name: 'TimeoutError' });
    throw e;
  } finally { clearTimeout(timer); }
}

export async function runBrowserApp(argv: string[], d: BrowserAppDeps): Promise<{ code: number; out: Record<string, unknown> }> {
  if (!d.creds || !d.publicBaseUrl) return { code: 2, out: { refused: 'needs the Twilio API key (TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET) and VOICE_PUBLIC_BASE_URL' } };
  const apply = argv.includes('--apply');
  const want = wantedApp(d.publicBaseUrl);
  try {
    const list = (await call(d, 'GET', `/Applications.json?FriendlyName=${encodeURIComponent(APP_NAME)}&PageSize=20`)) as { applications?: TwilioApp[] };
    const found = (list.applications ?? []).filter((a) => a.friendly_name === APP_NAME);
    if (found.length > 1) return { code: 2, out: { refused: 'more than one app has this name; delete the extras in Twilio first', sids: found.map((a) => a.sid) } };
    if (found.length === 1) {
      const changes = drift(found[0], want);
      if (!changes.length) return { code: 0, out: { action: 'none', appSid: found[0].sid, note: 'already correct' } };
      if (!apply) return { code: 0, out: { dry: true, action: 'update', appSid: found[0].sid, changes } };
      await call(d, 'POST', `/Applications/${found[0].sid}.json`, want);
      return { code: 0, out: { action: 'updated', appSid: found[0].sid, changes } };
    }
    if (!apply) return { code: 0, out: { dry: true, action: 'create', voiceUrl: want.VoiceUrl, statusCallback: want.StatusCallback } };
    const made = (await call(d, 'POST', '/Applications.json', want)) as TwilioApp;
    return { code: 0, out: { action: 'created', appSid: made.sid, next: 'set VOICE_BROWSER_CALL_APP_SID to this SID in the server env, then restart the backend' } };
  } catch (e) {
    const x = e as { name?: string; status?: number; code?: number | null };
    return { code: 1, out: { error_class: x.name || 'UpstreamUnavailable', status: x.status ?? null, twilio_code: x.code ?? null } };
  }
}

if (require.main === module) {
  (async () => {
    const { loadTwilioCredentials } = await import('../../services/voice/twilio/twilioCredentials');
    const c = loadTwilioCredentials();
    const r = await runBrowserApp(process.argv, {
      creds: c.ok ? { accountSid: c.creds.accountSid, apiKeySid: c.creds.apiKeySid, apiKeySecret: c.creds.apiKeySecret } : null,
      publicBaseUrl: process.env.VOICE_PUBLIC_BASE_URL, fetchImpl: fetch,
    });
    console.log(JSON.stringify(r.out));
    process.exit(r.code);
  })();
}
