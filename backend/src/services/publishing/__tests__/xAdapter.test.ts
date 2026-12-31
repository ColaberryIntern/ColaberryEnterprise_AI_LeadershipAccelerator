import { XAdapter } from '../xAdapter';
import { xWeightedLength } from '../xText';
import { classifyX } from '../xApi';
import { ProviderPublishError, type PublishMedia, type PublishPayload } from '../socialProviderAdapter';
import { SocialTransportError, type SocialHttp, type SocialHttpRequest, type SocialHttpResponse } from '../socialHttp';
import { memoryLedger } from './fakeLedger';

/**
 * Posting to X against a fake X API.
 *
 * What carries the weight:
 *   RETRY SAFETY - X has no idempotency key. A job that already created a post must return it with
 *     NO second POST /2/tweets; a job whose create call never answered must be refused, not guessed.
 *   CLASSIFICATION - 401 and spent credits are permanent; 429 and 5xx are transient.
 *   VALIDATION - 280 weighted characters, at most 4 images, no video.
 */

const NOW = new Date('2026-12-30T15:00:00Z');
const JOB = 'job-x-1';

const img = (n: number): PublishMedia => ({ ref: `media/b/${n}.png`, mimeType: 'image/png', altText: null, byteSize: 1000 });

function payload(over: Partial<PublishPayload> = {}): PublishPayload {
  return {
    jobId: JOB,
    provider: 'x',
    contentItemId: 'item-1',
    variantId: 'var-1',
    accountId: 'acct-1',
    text: 'Three stories about AI at work this week.',
    mediaRefs: [],
    media: [],
    poll: null,
    linkUrl: null,
    disclosureText: null,
    scheduledFor: NOW.toISOString(),
    contentRevision: 1,
    ...over,
  };
}

function fakeX(opts: { tweet?: SocialHttpResponse | Error; upload?: SocialHttpResponse } = {}) {
  const calls: SocialHttpRequest[] = [];
  let mediaN = 0;
  const http: SocialHttp = async (req) => {
    calls.push(req);
    if (req.url === 'https://api.x.com/2/media/upload') return opts.upload ?? { status: 200, headers: {}, body: { data: { id: `m${++mediaN}` } } };
    if (req.url === 'https://api.x.com/2/tweets') {
      if (opts.tweet instanceof Error) throw opts.tweet;
      return opts.tweet ?? { status: 201, headers: {}, body: { data: { id: '1870000000000000001', text: 'x' } } };
    }
    throw new Error(`unexpected ${req.method} ${req.url}`);
  };
  const tweets = () => calls.filter((c) => c.url.endsWith('/2/tweets'));
  return { http, calls, tweets };
}

function adapter(http: SocialHttp, ledger = memoryLedger().ledger) {
  return new XAdapter({ getToken: async () => 'fresh-token', readMedia: async () => Buffer.from('png-bytes'), http, ledger, clock: () => NOW });
}

describe('XAdapter.publish', () => {
  it('posts text once with the tracked link, and returns the tweet id and permalink', async () => {
    const f = fakeX();
    const r = await adapter(f.http).publish(payload({ linkUrl: 'https://myfreeaiclass.com/?utm_source=x' }), 'idem-1');
    expect(r.externalId).toBe('1870000000000000001');
    expect(r.permalink).toBe('https://x.com/i/web/status/1870000000000000001');
    expect(r.mode).toBe('live');
    expect(f.tweets()).toHaveLength(1);
    expect((f.tweets()[0].body as any).text).toContain('https://myfreeaiclass.com/?utm_source=x');
    expect(f.tweets()[0].headers.Authorization).toBe('Bearer fresh-token');
    expect(r.requestMetadata).toMatchObject({ has_link: true, reused_prior_post: false, idempotency_key: 'idem-1' });
    expect(JSON.stringify(r.requestMetadata)).not.toContain('fresh-token');
  });

  it('uploads each image first (v2 media upload, base64) and attaches the media ids', async () => {
    const f = fakeX();
    await adapter(f.http).publish(payload({ media: [img(1), img(2)], mediaRefs: ['media/b/1.png', 'media/b/2.png'] }), 'idem-1');
    const uploads = f.calls.filter((c) => c.url.endsWith('/media/upload'));
    expect(uploads).toHaveLength(2);
    expect((uploads[0].body as any)).toEqual({ media: Buffer.from('png-bytes').toString('base64'), media_category: 'tweet_image' });
    expect((f.tweets()[0].body as any).media).toEqual({ media_ids: ['m1', 'm2'] });
  });

  it('posts a poll with its options and duration in minutes', async () => {
    const f = fakeX();
    await adapter(f.http).publish(payload({ text: '', poll: { question: 'Which first?', options: ['Agents', 'RAG'], durationDays: 2 } }), 'idem-1');
    expect(f.tweets()[0].body).toEqual({ text: 'Which first?', poll: { options: ['Agents', 'RAG'], duration_minutes: 2880 } });
  });

  it('DUPLICATE GUARD: a second publish of the same job returns the first post and does not post again', async () => {
    const f = fakeX();
    const { ledger } = memoryLedger();
    const a = adapter(f.http, ledger);
    const first = await a.publish(payload(), 'idem-1');
    const second = await a.publish(payload(), 'idem-1');
    expect(second.externalId).toBe(first.externalId);
    expect(second.requestMetadata.reused_prior_post).toBe(true);
    expect(f.tweets()).toHaveLength(1);
  });

  it('a create call that never answered is refused on retry, permanently - and Retry in the queue clears it', async () => {
    const mem = memoryLedger();
    const timedOut = fakeX({ tweet: new SocialTransportError('X did not respond within 20000 ms.') });
    const first = await adapter(timedOut.http, mem.ledger).publish(payload(), 'idem-1').catch((e) => e);
    expect(first).toBeInstanceOf(ProviderPublishError);
    expect(first.permanent).toBe(true);
    expect(first.providerCode).toBe('x_post_outcome_unknown');

    const retry = fakeX();
    const again = await adapter(retry.http, mem.ledger).publish(payload(), 'idem-1').catch((e) => e);
    expect(again.providerCode).toBe('x_post_outcome_unknown');
    expect(retry.calls).toHaveLength(0);

    mem.manualRetry(JOB);
    const r = await adapter(retry.http, mem.ledger).publish(payload(), 'idem-1');
    expect(r.externalId).toBe('1870000000000000001');
    expect(retry.tweets()).toHaveLength(1);
  });

  it('a REJECTED create (X answered with an error) does not block the retry', async () => {
    const mem = memoryLedger();
    const busy = fakeX({ tweet: { status: 503, headers: {}, body: { title: 'Service Unavailable' } } });
    const e = await adapter(busy.http, mem.ledger).publish(payload(), 'idem-1').catch((x) => x);
    expect(e.permanent).toBe(false);
    const ok = fakeX();
    await adapter(ok.http, mem.ledger).publish(payload(), 'idem-1');
    expect(ok.tweets()).toHaveLength(1);
  });

  it('401 is permanent auth_failed; 429 and 5xx are transient', async () => {
    const auth = await adapter(fakeX({ tweet: { status: 401, headers: {}, body: { title: 'Unauthorized', detail: 'Unauthorized' } } }).http).publish(payload(), 'k').catch((e) => e);
    expect([auth.permanent, auth.providerCode]).toEqual([true, 'auth_failed']);
    const limited = await adapter(fakeX({ tweet: { status: 429, headers: {}, body: { title: 'Too Many Requests' } } }).http).publish(payload(), 'k').catch((e) => e);
    expect(limited.permanent).toBe(false);
    const down = await adapter(fakeX({ tweet: { status: 500, headers: {}, body: '' } }).http).publish(payload(), 'k').catch((e) => e);
    expect(down.permanent).toBe(false);
  });

  it('spent prepaid credits are permanent x_credits_exhausted, at 402 or a 403 naming credits', async () => {
    const pay = await adapter(fakeX({ tweet: { status: 402, headers: {}, body: { title: 'Payment Required' } } }).http).publish(payload(), 'k').catch((e) => e);
    expect([pay.permanent, pay.providerCode]).toEqual([true, 'x_credits_exhausted']);
    const forbidden = classifyX({ status: 403, headers: {}, body: { title: 'Forbidden', detail: 'Your account has no remaining credits.' } }, 'the post');
    expect([forbidden.permanent, forbidden.providerCode]).toEqual([true, 'x_credits_exhausted']);
    const dup = classifyX({ status: 403, headers: {}, body: { detail: 'You are not allowed to create a Tweet with duplicate content.' } }, 'the post');
    expect(dup.providerCode).toBe('x_duplicate_content');
    expect(classifyX({ status: 400, headers: {}, body: { title: 'Invalid Request' } }, 'x').permanent).toBe(true);
  });

  it('a 2xx with no post id is permanent (the post may exist) and blocks the retry', async () => {
    const mem = memoryLedger();
    const e = await adapter(fakeX({ tweet: { status: 201, headers: {}, body: {} } }).http, mem.ledger).publish(payload(), 'k').catch((x) => x);
    expect([e.permanent, e.providerCode]).toEqual([true, 'x_missing_post_id']);
    expect((await mem.ledger.last(JOB))?.kind).toBe('started');
  });

  it('refuses with no connected account, before any network call', async () => {
    const f = fakeX();
    const e = await adapter(f.http).publish(payload({ accountId: null }), 'k').catch((x) => x);
    expect(e.providerCode).toBe('no_account');
    expect(f.calls).toHaveLength(0);
  });
});

describe('XAdapter.validate', () => {
  const v = (over: Partial<PublishPayload>) => adapter(fakeX().http).validate(payload(over));

  it('280 characters pass; 281 do not', async () => {
    expect(await v({ text: 'a'.repeat(280) })).toEqual({ ok: true });
    const r = await v({ text: 'a'.repeat(281) });
    expect(r.ok).toBe(false);
  });

  it('counts a link as 23 and a CJK character or emoji as 2', () => {
    expect(xWeightedLength(`hi https://example.com/${'p'.repeat(200)}`)).toBe(3 + 23);
    expect(xWeightedLength('日本')).toBe(4);
    expect(xWeightedLength('😀')).toBe(2);
  });

  it('4 images pass; 5 do not', async () => {
    expect(await v({ media: [1, 2, 3, 4].map(img) })).toEqual({ ok: true });
    const r = await v({ media: [1, 2, 3, 4, 5].map(img) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(' ')).toMatch(/at most 4 images/);
  });

  it('refuses video with a reason that says it is not built, and refuses an empty post', async () => {
    const r = await v({ media: [{ ref: 'media/b/v.mp4', mimeType: 'video/mp4', altText: null, byteSize: 10 }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(' ')).toMatch(/Video posts to X are not built yet/);
    const empty = await v({ text: '' });
    expect(empty.ok).toBe(false);
  });

  it('refuses a poll with images, a 5th option, or a 26-character option', async () => {
    const poll = { question: 'q', options: ['a', 'b'], durationDays: 1 };
    expect(await v({ poll })).toEqual({ ok: true });
    expect((await v({ poll, media: [img(1)] })).ok).toBe(false);
    expect((await v({ poll: { ...poll, options: ['a', 'b', 'c', 'd', 'e'] } })).ok).toBe(false);
    expect((await v({ poll: { ...poll, options: ['a', 'b'.repeat(26)] } })).ok).toBe(false);
  });

  it('refuses an image over 5 MB', async () => {
    const r = await v({ media: [{ ...img(1), byteSize: 6 * 1024 * 1024 }] });
    expect(r.ok).toBe(false);
  });
});
