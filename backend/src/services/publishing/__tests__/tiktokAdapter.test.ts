import { TiktokAdapter } from '../tiktokAdapter';
import { chunkPlan, classifyTiktok, TIKTOK_CHUNK_BYTES } from '../tiktokApi';
import { resolvePrivacy, TIKTOK_STATUS_POLL_ATTEMPTS } from '../tiktokPost';
import type { PublishPayload } from '../socialProviderAdapter';
import type { SocialHttp, SocialHttpRequest, SocialHttpResponse } from '../socialHttp';
import { memoryLedger } from './fakeLedger';

/**
 * Direct Post to TikTok against a fake Content Posting API.
 *
 * What carries the weight:
 *   PRIVACY - an unaudited app posts SELF_ONLY, whatever the account allows, and says so.
 *   RETRY SAFETY - the publish id is remembered before any byte is sent; a retry asks TikTok about
 *     it instead of posting again.
 *   CLASSIFICATION - TikTok's error.code (also on HTTP 200) decides permanent vs transient.
 */

const NOW = new Date('2026-12-30T15:00:00Z');
const JOB = 'job-tt-1';
const PUBLIC_ACCOUNT = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'];

function payload(over: Partial<PublishPayload> = {}): PublishPayload {
  return {
    jobId: JOB,
    provider: 'tiktok',
    contentItemId: 'item-1',
    variantId: 'var-1',
    accountId: 'acct-1',
    text: 'Weekly Live recap #ai',
    mediaRefs: ['media/b/clip.mp4'],
    media: [{ ref: 'media/b/clip.mp4', mimeType: 'video/mp4', altText: null, byteSize: 11, durationMs: 30_000 }],
    poll: null,
    linkUrl: null,
    disclosureText: null,
    scheduledFor: NOW.toISOString(),
    contentRevision: 1,
    ...over,
  };
}

const ok = (data: unknown): SocialHttpResponse => ({ status: 200, headers: {}, body: { data, error: { code: 'ok', message: '' } } });

function fakeTiktok(opts: { statuses?: string[]; init?: SocialHttpResponse; creator?: SocialHttpResponse; failReason?: string } = {}) {
  const calls: SocialHttpRequest[] = [];
  let n = 0;
  const statuses = opts.statuses ?? ['PROCESSING_UPLOAD', 'PUBLISH_COMPLETE'];
  const http: SocialHttp = async (req) => {
    calls.push(req);
    if (req.url.endsWith('/post/publish/creator_info/query/')) {
      return opts.creator ?? ok({ creator_username: 'colaberry', privacy_level_options: PUBLIC_ACCOUNT, max_video_post_duration_sec: 600 });
    }
    if (req.url.endsWith('/post/publish/video/init/')) return opts.init ?? ok({ publish_id: `v_pub_${++n}`, upload_url: 'https://upload.tiktok.example/u1' });
    if (req.method === 'PUT' && req.url === 'https://upload.tiktok.example/u1') return { status: 201, headers: {}, body: '' };
    if (req.url.endsWith('/post/publish/status/fetch/')) {
      const status = statuses.length > 1 ? statuses.shift()! : statuses[0];
      return ok({ status, fail_reason: status === 'FAILED' ? (opts.failReason ?? 'file_format_check_failed') : undefined, publicaly_available_post_id: [] });
    }
    throw new Error(`unexpected ${req.method} ${req.url}`);
  };
  const inits = () => calls.filter((c) => c.url.endsWith('/video/init/'));
  return { http, calls, inits };
}

function adapter(http: SocialHttp, over: { env?: NodeJS.ProcessEnv; ledger?: ReturnType<typeof memoryLedger>['ledger']; now?: Date } = {}) {
  return new TiktokAdapter({
    getToken: async () => 'fresh-token',
    readMedia: async () => Buffer.from('video-bytes'),
    http,
    ledger: over.ledger ?? memoryLedger().ledger,
    clock: () => over.now ?? NOW,
    sleep: async () => undefined,
    env: over.env ?? {},
  });
}

describe('TiktokAdapter.publish', () => {
  it('queries the creator, inits FILE_UPLOAD, PUTs the bytes, polls to PUBLISH_COMPLETE', async () => {
    const f = fakeTiktok();
    const r = await adapter(f.http).publish(payload(), 'idem-1');
    expect(f.calls.map((c) => `${c.method} ${c.url.replace('https://open.tiktokapis.com/v2', '')}`)).toEqual([
      'POST /post/publish/creator_info/query/',
      'POST /post/publish/video/init/',
      'PUT https://upload.tiktok.example/u1',
      'POST /post/publish/status/fetch/',
      'POST /post/publish/status/fetch/',
    ]);
    const init = f.inits()[0].body as any;
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: 11, chunk_size: 11, total_chunk_count: 1 });
    expect(init.post_info.title).toBe('Weekly Live recap #ai');
    expect(f.calls[2].headers['Content-Range']).toBe('bytes 0-10/11');
    expect(r.externalId).toBe('v_pub_1');
    expect(r.mode).toBe('live');
    expect(JSON.stringify(r.requestMetadata)).not.toMatch(/fresh-token|upload\.tiktok/);
  });

  it('FORCED PRIVATE: unaudited, a public account still gets SELF_ONLY, and the receipt says it was forced', async () => {
    const f = fakeTiktok();
    const r = await adapter(f.http, { env: {} }).publish(payload(), 'idem-1');
    expect((f.inits()[0].body as any).post_info.privacy_level).toBe('SELF_ONLY');
    expect(r.requestMetadata).toMatchObject({ privacy: 'SELF_ONLY', privacy_forced_private: true });
  });

  it('audited (TIKTOK_API_AUDITED=true), the post is PUBLIC_TO_EVERYONE when the account allows it', async () => {
    const f = fakeTiktok();
    const r = await adapter(f.http, { env: { TIKTOK_API_AUDITED: 'true' } }).publish(payload(), 'idem-1');
    expect((f.inits()[0].body as any).post_info.privacy_level).toBe('PUBLIC_TO_EVERYONE');
    expect(r.requestMetadata).toMatchObject({ privacy: 'PUBLIC_TO_EVERYONE', privacy_forced_private: false });
  });

  it('DUPLICATE GUARD: a retry after the post completed returns it with no second init or upload', async () => {
    const mem = memoryLedger();
    const f = fakeTiktok({ statuses: ['PUBLISH_COMPLETE'] });
    const first = await adapter(f.http, { ledger: mem.ledger }).publish(payload(), 'idem-1');
    const second = await adapter(f.http, { ledger: mem.ledger }).publish(payload(), 'idem-1');
    expect(second.externalId).toBe(first.externalId);
    expect(second.requestMetadata).toMatchObject({ reused_prior_post: true, privacy_forced_private: true });
    expect(f.inits()).toHaveLength(1);
    expect(f.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('still processing after the bounded polls is TRANSIENT, and the retry polls the same publish id', async () => {
    const mem = memoryLedger();
    const slow = fakeTiktok({ statuses: ['PROCESSING_UPLOAD'] });
    const e = await adapter(slow.http, { ledger: mem.ledger }).publish(payload(), 'idem-1').catch((x) => x);
    expect([e.permanent, e.providerCode]).toEqual([false, 'tiktok_still_processing']);
    expect(slow.calls.filter((c) => c.url.endsWith('/status/fetch/'))).toHaveLength(TIKTOK_STATUS_POLL_ATTEMPTS);

    const later = fakeTiktok({ statuses: ['PUBLISH_COMPLETE'] });
    const r = await adapter(later.http, { ledger: mem.ledger }).publish(payload(), 'idem-1');
    expect(r.externalId).toBe('v_pub_1');
    expect(later.inits()).toHaveLength(0);
    expect((later.calls[0].body as any).publish_id).toBe('v_pub_1');
  });

  it('a prior publish that FAILED is safe to post afresh', async () => {
    const mem = memoryLedger();
    const failed = fakeTiktok({ statuses: ['FAILED'], failReason: 'internal' });
    const e = await adapter(failed.http, { ledger: mem.ledger }).publish(payload(), 'idem-1').catch((x) => x);
    expect([e.permanent, e.providerCode]).toEqual([false, 'tiktok_internal']);
    const retry = fakeTiktok({ statuses: ['FAILED', 'PUBLISH_COMPLETE'] });
    await adapter(retry.http, { ledger: mem.ledger }).publish(payload(), 'idem-1');
    expect(retry.inits()).toHaveLength(1);
  });

  it('a prior publish still "uploading" past the one-hour upload window can never finish, so a fresh post is safe', async () => {
    const mem = memoryLedger(() => NOW);
    await mem.ledger.record(JOB, 'tiktok', { kind: 'created', externalId: 'v_pub_old', detail: {} });
    const f = fakeTiktok({ statuses: ['PROCESSING_UPLOAD', 'PUBLISH_COMPLETE'] });
    await adapter(f.http, { ledger: mem.ledger, now: new Date(NOW.getTime() + 61 * 60_000) }).publish(payload(), 'idem-1');
    expect(f.inits()).toHaveLength(1);
  });

  it('access_token_invalid is permanent auth_failed; rate limits and spam caps are transient (also on HTTP 200)', async () => {
    const auth = await adapter(fakeTiktok({ creator: { status: 401, headers: {}, body: { error: { code: 'access_token_invalid', message: 'The access token is invalid.' } } } }).http).publish(payload(), 'k').catch((x) => x);
    expect([auth.permanent, auth.providerCode]).toEqual([true, 'auth_failed']);
    const spam = await adapter(fakeTiktok({ creator: { status: 200, headers: {}, body: { data: {}, error: { code: 'spam_risk_too_many_posts' } } } }).http).publish(payload(), 'k').catch((x) => x);
    expect([spam.permanent, spam.providerCode]).toEqual([false, 'spam_risk_too_many_posts']);
    const limited = await adapter(fakeTiktok({ init: { status: 429, headers: {}, body: { error: { code: 'rate_limit_exceeded' } } } }).http).publish(payload(), 'k').catch((x) => x);
    expect(limited.permanent).toBe(false);
    expect(classifyTiktok({ status: 502, headers: {}, body: '' }, 'x')!.permanent).toBe(false);
    expect(classifyTiktok({ status: 403, headers: {}, body: { error: { code: 'unaudited_client_can_only_post_to_private_accounts' } } }, 'x')!.permanent).toBe(true);
    expect(classifyTiktok(ok({}), 'x')).toBeNull();
  });

  it('a video longer than this creator may post is refused before init', async () => {
    const f = fakeTiktok({ creator: ok({ privacy_level_options: ['SELF_ONLY'], max_video_post_duration_sec: 15 }) });
    const e = await adapter(f.http).publish(payload(), 'k').catch((x) => x);
    expect(e.providerCode).toBe('tiktok_video_too_long');
    expect(f.inits()).toHaveLength(0);
  });
});

describe('TiktokAdapter.validate', () => {
  const v = (over: Partial<PublishPayload>) => adapter(fakeTiktok().http).validate(payload(over));

  it('one video passes; no video, a photo, or two videos do not', async () => {
    expect(await v({})).toEqual({ ok: true });
    expect((await v({ media: [] })).ok).toBe(false);
    const photo = await v({ media: [{ ref: 'media/b/p.png', mimeType: 'image/png', altText: null, byteSize: 10 }] });
    expect(photo.ok).toBe(false);
    if (!photo.ok) expect(photo.reasons.join(' ')).toMatch(/Photo posts to TikTok are not built yet/);
    const two = payload().media[0];
    expect((await v({ media: [two, { ...two, ref: 'media/b/2.mp4' }] })).ok).toBe(false);
  });

  it('caption 2200 passes; 2201 does not; polls are refused', async () => {
    expect(await v({ text: 'a'.repeat(2200) })).toEqual({ ok: true });
    expect((await v({ text: 'a'.repeat(2201) })).ok).toBe(false);
    expect((await v({ poll: { question: 'q', options: ['a', 'b'], durationDays: 1 } })).ok).toBe(false);
  });
});

describe('chunking and privacy rules', () => {
  it('one PUT under a chunk; otherwise floor(size/chunk) chunks with the remainder in the last', () => {
    expect(chunkPlan(11)).toEqual({ chunkSize: 11, count: 1 });
    expect(chunkPlan(TIKTOK_CHUNK_BYTES * 5 + 123)).toEqual({ chunkSize: TIKTOK_CHUNK_BYTES, count: 5 });
  });

  it('sends every byte exactly once across chunks, in order', async () => {
    const size = TIKTOK_CHUNK_BYTES * 2 + 7;
    const f = fakeTiktok();
    const a = new TiktokAdapter({ getToken: async () => 't', readMedia: async () => Buffer.alloc(size), http: f.http, ledger: memoryLedger().ledger, clock: () => NOW, sleep: async () => undefined, env: {} });
    await a.publish(payload({ media: [{ ...payload().media[0], byteSize: size }] }), 'k');
    const ranges = f.calls.filter((c) => c.method === 'PUT').map((c) => c.headers['Content-Range']);
    expect(ranges).toEqual([`bytes 0-${TIKTOK_CHUNK_BYTES - 1}/${size}`, `bytes ${TIKTOK_CHUNK_BYTES}-${size - 1}/${size}`]);
  });

  it('a private account, audited, posts to followers; with no usable option the post is refused', () => {
    expect(resolvePrivacy(['FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], true)).toEqual({ level: 'FOLLOWER_OF_CREATOR', forcedPrivate: false });
    expect(() => resolvePrivacy([], false)).toThrow(/none of the privacy levels/);
  });
});
