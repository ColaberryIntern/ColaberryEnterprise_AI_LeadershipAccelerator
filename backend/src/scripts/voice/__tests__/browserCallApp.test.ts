import { APP_NAME, drift, runBrowserApp, wantedApp, type BrowserAppDeps } from '../browserCallApp';

// AB3.4: the TwiML App for console browser test calls. Dry by default, idempotent, nothing else on the account.
const BASE = 'https://enterprise.example.test';
const CREDS = { accountSid: 'AC' + 'a'.repeat(32), apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'secret-for-tests-0123456789' }; // gitleaks:allow (fake test value)
const APP = 'AP' + 'c'.repeat(32);
const good = { sid: APP, friendly_name: APP_NAME, voice_url: `${BASE}/api/webhook/voice/twilio/browser`, voice_method: 'POST', status_callback: `${BASE}/api/webhook/voice/twilio/browser-status`, status_callback_method: 'POST' };

function twilio(apps: object[], over: { status?: number } = {}) {
  const calls: Array<{ method: string; url: string; body?: string; auth?: string }> = [];
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, body: init.body as string | undefined, auth: (init.headers as Record<string, string>).Authorization });
    const ok = !over.status;
    const json = init.method === 'GET' ? { applications: apps } : { ...good, sid: APP };
    return { ok, status: over.status ?? 200, json: async () => (ok ? json : { code: 20003 }) } as Response;
  }) as unknown as typeof fetch;
  const d: BrowserAppDeps = { creds: CREDS, publicBaseUrl: BASE, fetchImpl };
  return { d, calls };
}

describe('voice:browser-app (AB3.4)', () => {
  it('a dry run with no app reports the create and writes nothing', async () => {
    const { d, calls } = twilio([]);
    const r = await runBrowserApp([], d);
    expect(r.out).toMatchObject({ dry: true, action: 'create', voiceUrl: good.voice_url, statusCallback: good.status_callback });
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('--apply creates exactly the app we want, with the API key, and says what to set next', async () => {
    const { d, calls } = twilio([]);
    const r = await runBrowserApp(['--apply'], d);
    expect(r.out).toMatchObject({ action: 'created', appSid: APP });
    expect(calls[1]).toMatchObject({ method: 'POST', url: `https://api.twilio.com/2010-04-01/Accounts/${CREDS.accountSid}/Applications.json` });
    expect(Object.fromEntries(new URLSearchParams(calls[1].body))).toEqual(wantedApp(BASE));
    expect(calls[1].auth).toBe(`Basic ${Buffer.from(`${CREDS.apiKeySid}:${CREDS.apiKeySecret}`).toString('base64')}`);
    expect(JSON.stringify(r.out)).not.toContain(CREDS.apiKeySecret);
  });

  it('a second run with the app already right changes nothing, even with --apply (idempotent)', async () => {
    const { d, calls } = twilio([good]);
    expect((await runBrowserApp(['--apply'], d)).out).toEqual({ action: 'none', appSid: APP, note: 'already correct' });
    expect(calls).toHaveLength(1);
  });

  it('an app whose URLs drifted is reported (dry) and fixed in place (--apply), never duplicated', async () => {
    const stale = { ...good, voice_url: 'https://old.example/x' };
    expect((await runBrowserApp([], twilio([stale]).d)).out).toEqual({ dry: true, action: 'update', appSid: APP, changes: ['VoiceUrl'] });
    const { d, calls } = twilio([stale]);
    expect((await runBrowserApp(['--apply'], d)).out).toMatchObject({ action: 'updated', changes: ['VoiceUrl'] });
    expect(calls[1].url).toContain(`/Applications/${APP}.json`);
    expect(drift(good, wantedApp(BASE))).toEqual([]);
  });

  it('refuses without credentials or a public URL, or with two apps of the same name', async () => {
    expect((await runBrowserApp([], { ...twilio([]).d, creds: null })).code).toBe(2);
    expect((await runBrowserApp([], { ...twilio([]).d, publicBaseUrl: undefined })).code).toBe(2);
    expect((await runBrowserApp(['--apply'], twilio([good, { ...good, sid: 'AP' + 'd'.repeat(32) }]).d)).code).toBe(2);
  });

  it('a Twilio refusal or a hang is exit 1 with its class and code only; nothing is retried', async () => {
    const denied = twilio([], { status: 401 });
    expect(await runBrowserApp(['--apply'], denied.d)).toEqual({ code: 1, out: { error_class: 'AuthError', status: 401, twilio_code: 20003 } });
    expect(denied.calls).toHaveLength(1);
    const hang = { ...twilio([]).d, timeoutMs: 5, fetchImpl: ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as unknown as typeof fetch };
    expect((await runBrowserApp([], hang)).out).toMatchObject({ error_class: 'TimeoutError' });
  });
});
