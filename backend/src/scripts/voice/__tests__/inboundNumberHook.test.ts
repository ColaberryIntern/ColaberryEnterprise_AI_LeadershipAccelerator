import fs from 'fs';
import path from 'path';
import { INBOUND_PATH, runInboundHook, wantedUrl, type HookDeps } from '../inboundNumberHook';

const NUMBER_ID = 'd062263f-2c72-4346-89ff-952a9be472a7';
const SID = `PN${'a'.repeat(32)}`;
const BASE = 'https://voice.example.org';
const PREV = { url: 'https://demo.twilio.com/welcome/voice/', method: 'GET' };
const CREDS = { accountSid: `AC${'b'.repeat(32)}`, apiKeySid: `SK${'c'.repeat(32)}`, apiKeySecret: 'shh-secret-value' };

/** A fake Twilio number resource: GET returns the stored webhook, POST changes it. Records every request. */
function fakeTwilio(start: { url: string | null; method: string | null } = PREV, opts: { failWith?: number; hang?: boolean; ignorePost?: boolean } = {}) {
  const state = { voice_url: start.url, voice_method: start.method };
  const requests: Array<{ method: string; url: string; body?: string; auth?: string }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    requests.push({ method: init.method as string, url, body: init.body as string | undefined, auth: (init.headers as Record<string, string>).Authorization });
    if (opts.hang) return new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    if (opts.failWith) return { ok: false, status: opts.failWith, json: async () => ({ code: 20003 }) };
    if (init.method === 'POST' && !opts.ignorePost) {
      const f = new URLSearchParams(init.body as string);
      state.voice_url = f.get('VoiceUrl'); state.voice_method = f.get('VoiceMethod');
    }
    return { ok: true, status: 200, json: async () => ({ sid: SID, ...state }) };
  }) as unknown as typeof fetch;
  return { state, requests, fetchImpl };
}
const deps = (t: ReturnType<typeof fakeTwilio>, over: Partial<HookDeps> = {}): HookDeps => ({
  creds: CREDS, publicBaseUrl: BASE, fetchImpl: t.fetchImpl, timeoutMs: 50,
  findLine: async (id) => (id === NUMBER_ID ? { numberRef: 'test-line', providerNumberId: SID, provider: 'twilio' } : null),
  ...over,
});
const run = (argv: string[], d: HookDeps) => runInboundHook(['node', 'hook', '--number-id', NUMBER_ID, '--expect-ref', 'test-line', ...argv], d);

it('the target is our signed inbound webhook route', () => {
  expect(wantedUrl(BASE)).toBe(`${BASE}/api/webhook/voice/twilio/inbound`);
  const routes = fs.readFileSync(path.join(__dirname, '../../../routes/voiceWebhookRoutes.ts'), 'utf8');
  expect(routes).toContain(`'${INBOUND_PATH}'`);
  expect(routes).toMatch(/twilio\/inbound', h\.gate, body, h\.verifyTwilio\('inbound'\)/);
});

it('dry run by default: reads, reports previous + wanted, writes nothing', async () => {
  const t = fakeTwilio();
  const r = await run([], deps(t));
  expect(r).toMatchObject({ code: 0, out: { dry: true, action: 'point', previous: PREV, wanted: { url: `${BASE}${INBOUND_PATH}`, method: 'POST' } } });
  expect(t.requests.every((q) => q.method === 'GET')).toBe(true);
});

it('a wrong --expect-ref is refused BEFORE any Twilio call', async () => {
  const t = fakeTwilio();
  const r = await runInboundHook(['node', 'hook', '--number-id', NUMBER_ID, '--expect-ref', 'cora-line', '--apply'], deps(t));
  expect(r).toMatchObject({ code: 2, out: { refused: 'number_ref_mismatch' } });
  expect(t.requests).toHaveLength(0);
});

it('refuses an unknown number, a bad id, a non-Twilio row and mixed flags without calling Twilio', async () => {
  const t = fakeTwilio();
  expect((await runInboundHook(['node', 'hook', '--number-id', '11111111-1111-1111-1111-111111111111', '--expect-ref', 'test-line'], deps(t))).out.refused).toBe('number_not_found');
  expect((await runInboundHook(['node', 'hook', '--number-id', 'x', '--expect-ref', 'test-line'], deps(t))).code).toBe(2);
  expect((await run(['--apply', '--restore'], deps(t))).code).toBe(2);
  expect((await run([], deps(t, { findLine: async () => ({ numberRef: 'test-line', providerNumberId: 'nope', provider: 'twilio' }) }))).out.refused).toBe('not_a_twilio_number');
  expect(t.requests).toHaveLength(0);
});

it('--apply points the line, verifies by reading back, and prints the exact previous URL and method plus the undo', async () => {
  const t = fakeTwilio();
  const r = await run(['--apply'], deps(t));
  expect(r).toMatchObject({ code: 0, out: { action: 'pointed', verified: true, previous: PREV, now: { url: `${BASE}${INBOUND_PATH}`, method: 'POST' } } });
  expect(r.out.undo).toBe(`--restore --previous-url ${PREV.url} --previous-method ${PREV.method}`);
  const post = t.requests.find((q) => q.method === 'POST')!;
  expect(Object.fromEntries(new URLSearchParams(post.body))).toEqual({ VoiceUrl: `${BASE}${INBOUND_PATH}`, VoiceMethod: 'POST' }); // nothing else changes
});

it('a second --apply is already_pointed and writes nothing', async () => {
  const t = fakeTwilio();
  await run(['--apply'], deps(t));
  const posts = t.requests.filter((q) => q.method === 'POST').length;
  const r = await run(['--apply'], deps(t));
  expect(r.out.action).toBe('already_pointed');
  expect(t.requests.filter((q) => q.method === 'POST').length).toBe(posts);
});

it('--restore writes back EXACTLY the previous URL and method (byte for byte), and verifies', async () => {
  const t = fakeTwilio();
  const applied = await run(['--apply'], deps(t));
  const prev = applied.out.previous as { url: string; method: string };
  const r = await run(['--restore', '--previous-url', prev.url, '--previous-method', prev.method], deps(t));
  expect(r).toMatchObject({ code: 0, out: { action: 'restored', verified: true } });
  expect(t.state.voice_url).toBe(PREV.url);
  expect(t.state.voice_method).toBe(PREV.method);
});

it('--restore refuses a non-https URL, a URL with a query string, or a bad method', async () => {
  const t = fakeTwilio();
  expect((await run(['--restore', '--previous-url', 'http://demo.twilio.com/x', '--previous-method', 'POST'], deps(t))).code).toBe(2);
  expect((await run(['--restore', '--previous-url', 'https://x.example/a?token=1', '--previous-method', 'POST'], deps(t))).code).toBe(2);
  expect((await run(['--restore', '--previous-url', 'https://x.example/a', '--previous-method', 'PUT'], deps(t))).code).toBe(2);
  expect(t.requests).toHaveLength(0);
});

it('a current webhook with a query string is never printed and stops the run', async () => {
  const t = fakeTwilio({ url: 'https://old.example/hook?key=SECRET123', method: 'POST' });
  const r = await run(['--apply'], deps(t));
  expect(r).toMatchObject({ code: 2, out: { refused: 'previous_has_query', previous_has_query: true } });
  expect(JSON.stringify(r.out)).not.toContain('SECRET123');
  expect(t.requests.some((q) => q.method === 'POST')).toBe(false);
});

it('Twilio 5xx / 401 / timeout: exit 1 with an error class, no claim of success', async () => {
  expect((await run(['--apply'], deps(fakeTwilio(PREV, { failWith: 503 })))).out).toMatchObject({ error_class: 'UpstreamStatus', status: 503 });
  expect((await run(['--apply'], deps(fakeTwilio(PREV, { failWith: 401 })))).out).toMatchObject({ error_class: 'AuthError' });
  const hung = await run(['--apply'], deps(fakeTwilio(PREV, { hang: true })));
  expect(hung).toMatchObject({ code: 1, out: { error_class: 'TimeoutError' } });
  expect(hung.out.action).toBeUndefined();
});

it('a write Twilio did not apply is reported as unverified (exit 1)', async () => {
  const r = await run(['--apply'], deps(fakeTwilio(PREV, { ignorePost: true })));
  expect(r).toMatchObject({ code: 1, out: { action: 'pointed', verified: false } });
});

it('missing credentials or base URL: refused, no call', async () => {
  const t = fakeTwilio();
  expect((await run(['--apply'], deps(t, { creds: null }))).code).toBe(2);
  expect((await run(['--apply'], deps(t, { publicBaseUrl: undefined }))).code).toBe(2);
  expect(t.requests).toHaveLength(0);
});

it('credentials never appear in the output', async () => {
  const t = fakeTwilio();
  const outs = [await run([], deps(t)), await run(['--apply'], deps(t)), await run(['--apply'], deps(fakeTwilio(PREV, { failWith: 401 })))];
  const text = JSON.stringify(outs);
  expect(text).not.toContain(CREDS.apiKeySecret);
  expect(text).not.toContain(CREDS.apiKeySid);
});

it('no file in this feature carries the test line digits', () => {
  const src = fs.readFileSync(path.join(__dirname, '../inboundNumberHook.ts'), 'utf8') + fs.readFileSync(__filename, 'utf8');
  expect(src).not.toMatch(new RegExp(['70', '90'].join('')));
});
