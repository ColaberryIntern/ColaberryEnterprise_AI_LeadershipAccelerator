/**
 * voice:numbers:hook (BC 10645021244, auto-shop demo): point ONE test line's Twilio voice webhook at our signed inbound
 * route, or put back exactly what was there. This is the step numberAdmin.ts keeps separate ("pointing a real line at
 * us stays a separate step the owner approves"): run --apply only with Ali's approval for that line.
 *
 *   node dist/scripts/voice/inboundNumberHook.js --number-id <uuid> --expect-ref test-line
 *       dry run (default): reads the number at Twilio and reports what --apply would change
 *   node dist/scripts/voice/inboundNumberHook.js --number-id <uuid> --expect-ref test-line --apply
 *       sets VoiceUrl = <VOICE_PUBLIC_BASE_URL>/api/webhook/voice/twilio/inbound (POST), reads it back, and prints
 *       previous: {url, method} — copy that into the run's verification log; it is what --restore needs
 *   node dist/scripts/voice/inboundNumberHook.js --number-id <uuid> --expect-ref test-line --restore --previous-url <url> --previous-method POST|GET
 *       writes back exactly that URL and method, then reads it back
 *
 * Safety: the number is found by our own row (voice_numbers id -> provider_number_id) and refused unless its reference
 * equals --expect-ref, before any Twilio call. Only VoiceUrl and VoiceMethod change; nothing else on the number or the
 * account. A current URL carrying a query string is never printed or stored (it could hold a token): the run stops
 * with previous_has_query and a person decides. Every request has a 15 s timeout and no retry; credentials are never
 * printed. Idempotent: a line already pointed at us is reported and left alone. Exit: 0 ok, 2 refused, 1 error.
 */
export const INBOUND_PATH = '/api/webhook/voice/twilio/inbound';
const API = 'https://api.twilio.com/2010-04-01';

export interface HookCreds { accountSid: string; apiKeySid: string; apiKeySecret: string }
export interface HeldLine { numberRef: string; providerNumberId: string; provider: string }
export interface HookDeps {
  creds: HookCreds | null;
  publicBaseUrl: string | undefined;
  findLine: (numberId: string) => Promise<HeldLine | null>;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
}
interface TwilioNumber { sid: string; voice_url: string | null; voice_method: string | null }
export type HookResult = { code: number; out: Record<string, unknown> };

const arg = (argv: string[], name: string): string | undefined => { const i = argv.indexOf(name); return i > -1 ? argv[i + 1] : undefined; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PN_SID = /^PN[0-9a-f]{32}$/;

export function wantedUrl(base: string): string { return new URL(INBOUND_PATH, base).toString(); }

async function twilio(d: HookDeps, method: 'GET' | 'POST', sid: string, form?: Record<string, string>): Promise<TwilioNumber> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), d.timeoutMs ?? 15_000);
  try {
    const auth = `Basic ${Buffer.from(`${d.creds!.apiKeySid}:${d.creds!.apiKeySecret}`).toString('base64')}`;
    const r = await d.fetchImpl(`${API}/Accounts/${d.creds!.accountSid}/IncomingPhoneNumbers/${sid}.json`, {
      method, signal: ctl.signal,
      headers: { Authorization: auth, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Twilio ${r.status}`), { name: r.status === 401 || r.status === 403 ? 'AuthError' : r.status === 429 ? 'RateLimitError' : 'UpstreamStatus', status: r.status, code: (body as { code?: number }).code ?? null });
    return body as TwilioNumber;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw Object.assign(new Error('no response from Twilio'), { name: 'TimeoutError' });
    throw e;
  } finally { clearTimeout(timer); }
}

const hasQuery = (url: string | null): boolean => !!url && url.includes('?');
const current = (n: TwilioNumber) => ({ url: n.voice_url ?? '', method: (n.voice_method ?? 'POST').toUpperCase() });

export async function runInboundHook(argv: string[], d: HookDeps): Promise<HookResult> {
  const numberId = arg(argv, '--number-id');
  const expectRef = arg(argv, '--expect-ref');
  const apply = argv.includes('--apply'); const restore = argv.includes('--restore');
  if (!numberId || !UUID.test(numberId) || !expectRef || (apply && restore)) {
    return { code: 2, out: { refused: 'usage: --number-id <uuid> --expect-ref <number reference> [--apply | --restore --previous-url <https url> --previous-method POST|GET]' } };
  }
  const line = await d.findLine(numberId);
  if (!line) return { code: 2, out: { refused: 'number_not_found' } };
  if (line.numberRef !== expectRef) return { code: 2, out: { refused: 'number_ref_mismatch', expected: expectRef, actual: line.numberRef } };
  if (line.provider !== 'twilio' || !PN_SID.test(line.providerNumberId)) return { code: 2, out: { refused: 'not_a_twilio_number' } };

  let target: { url: string; method: string };
  if (restore) {
    const url = arg(argv, '--previous-url') ?? '';
    const method = (arg(argv, '--previous-method') ?? '').toUpperCase();
    if (!/^https:\/\/[^\s?#]+$/.test(url) || !['GET', 'POST'].includes(method)) return { code: 2, out: { refused: 'restore needs --previous-url (https, no query string) and --previous-method POST|GET' } };
    target = { url, method };
  } else {
    if (!d.creds || !d.publicBaseUrl) return { code: 2, out: { refused: 'needs the Twilio API key (TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET) and VOICE_PUBLIC_BASE_URL' } };
    target = { url: wantedUrl(d.publicBaseUrl), method: 'POST' };
  }
  if (!d.creds) return { code: 2, out: { refused: 'needs the Twilio API key (TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET)' } };

  try {
    const before = await twilio(d, 'GET', line.providerNumberId);
    if (hasQuery(before.voice_url)) return { code: 2, out: { refused: 'previous_has_query', previous_has_query: true, note: 'the current webhook carries a query string; it is not printed. Decide by hand in the Twilio console.' } };
    const previous = current(before);
    if (previous.url === target.url && previous.method === target.method) {
      return { code: 0, out: { action: restore ? 'already_restored' : 'already_pointed', numberRef: line.numberRef, current: previous } };
    }
    if (!apply && !restore) return { code: 0, out: { dry: true, action: 'point', numberRef: line.numberRef, previous, wanted: target } };
    await twilio(d, 'POST', line.providerNumberId, { VoiceUrl: target.url, VoiceMethod: target.method });
    const after = current(await twilio(d, 'GET', line.providerNumberId));
    const took = after.url === target.url && after.method === target.method;
    return { code: took ? 0 : 1, out: { action: restore ? 'restored' : 'pointed', numberRef: line.numberRef, previous, now: after, verified: took,
      ...(restore ? {} : { undo: `--restore --previous-url ${previous.url || '<none>'} --previous-method ${previous.method}` }) } };
  } catch (e) {
    const x = e as { name?: string; status?: number; code?: number | null };
    return { code: 1, out: { error_class: x.name || 'UpstreamUnavailable', status: x.status ?? null, twilio_code: x.code ?? null } };
  }
}

if (require.main === module) {
  (async () => {
    const { loadTwilioCredentials } = await import('../../services/voice/twilio/twilioCredentials');
    const { sequelize } = await import('../../config/database');
    const { QueryTypes } = await import('sequelize');
    const c = loadTwilioCredentials();
    const r = await runInboundHook(process.argv, {
      creds: c.ok ? { accountSid: c.creds.accountSid, apiKeySid: c.creds.apiKeySid, apiKeySecret: c.creds.apiKeySecret } : null,
      publicBaseUrl: process.env.VOICE_PUBLIC_BASE_URL,
      findLine: async (id) => (await sequelize.query<HeldLine>(
        'SELECT number_ref AS "numberRef", provider_number_id AS "providerNumberId", provider FROM voice_numbers WHERE id = :id AND status = \'active\'',
        { replacements: { id }, type: QueryTypes.SELECT }))[0] ?? null,
      fetchImpl: fetch,
    });
    console.log(JSON.stringify(r.out, null, 2));
    process.exit(r.code);
  })().catch((e: Error) => { console.error(JSON.stringify({ level: 'error', event: 'voice_inbound_hook_failed', error_class: e.name || 'Error' })); process.exit(1); });
}
