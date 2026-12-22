import { YoutubeAdapter } from '../youtubeAdapter';
import { jobTagFor } from '../youtubeUpload';
import { youtubeVideoMeta } from '../youtubeMeta';
import { ProviderPublishError, type PublishPayload } from '../socialProviderAdapter';
import type { YoutubeHttp, YoutubeHttpRequest, YoutubeHttpResponse } from '../youtubeHttp';

/**
 * Uploading to a YouTube channel against a fake Google API.
 *
 * What carries the weight:
 *   RETRY SAFETY - YouTube has no idempotency key. A video already on the channel carrying this
 *     job's tag must be reused, with NO second upload.
 *   CLASSIFICATION - quota is transient (tomorrow it works), a 401 or a 400 is permanent.
 *   PRIVACY - an unaudited project uploads private, whatever the operator asked for.
 */

const NOW = new Date('2026-12-22T15:00:00Z');
const JOB = '6f0d2c1e-1111-4a2b-9c3d-abcdefabcdef';
const TAG = jobTagFor(JOB);

function payload(over: Partial<PublishPayload> = {}): PublishPayload {
  return {
    jobId: JOB,
    provider: 'youtube',
    contentItemId: 'item-1',
    variantId: 'var-1',
    accountId: 'acct-1',
    text: 'Weekly Live recap: three stories about AI at work.',
    mediaRefs: ['media/b/abc.mp4'],
    media: [{ ref: 'media/b/abc.mp4', mimeType: 'video/mp4', altText: null, byteSize: 1024, durationMs: 60_000 }],
    poll: null,
    linkUrl: 'https://myfreeaiclass.com/?utm_source=youtube',
    disclosureText: null,
    scheduledFor: NOW.toISOString(),
    contentRevision: 1,
    youtube: youtubeVideoMeta('Weekly Live recap', { youtube: { tags: ['ai'] } }, {}),
    ...over,
  };
}

function fakeGoogle(opts: { existingTags?: string[]; session?: YoutubeHttpResponse; put?: YoutubeHttpResponse } = {}) {
  const calls: YoutubeHttpRequest[] = [];
  const http: YoutubeHttp = async (req) => {
    calls.push(req);
    if (req.url.includes('/channels?')) return { status: 200, headers: {}, body: { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UUplaylist' } } }] } };
    if (req.url.includes('/playlistItems?')) return { status: 200, headers: {}, body: { items: [{ contentDetails: { videoId: 'old1' } }] } };
    if (req.url.includes('/videos?part=snippet,status&id=')) {
      return { status: 200, headers: {}, body: { items: [{ id: 'old1', snippet: { tags: opts.existingTags ?? ['unrelated'] }, status: { privacyStatus: 'private' } }] } };
    }
    if (req.method === 'POST' && req.url.includes('/upload/youtube/v3/videos')) {
      return opts.session ?? { status: 200, headers: { location: 'https://upload.example/session-1' }, body: '' };
    }
    if (req.method === 'PUT' && req.url === 'https://upload.example/session-1') {
      return opts.put ?? { status: 200, headers: {}, body: { id: 'vid123', status: { privacyStatus: 'private' } } };
    }
    throw new Error(`unexpected ${req.method} ${req.url}`);
  };
  return { http, calls };
}

function adapter(http: YoutubeHttp) {
  return new YoutubeAdapter({
    getToken: async () => 'fresh-token',
    readMedia: async () => Buffer.from('video-bytes'),
    http,
    clock: () => NOW,
  });
}

describe('YoutubeAdapter.publish', () => {
  it('uploads once, with title, description, tags plus the job tag, and private status', async () => {
    const g = fakeGoogle();
    const r = await adapter(g.http).publish(payload(), 'idem-1');
    expect(r.externalId).toBe('vid123');
    expect(r.permalink).toBe('https://www.youtube.com/watch?v=vid123');
    expect(r.mode).toBe('live');
    const start = g.calls.find((c) => c.method === 'POST')!;
    const body = start.body as any;
    expect(body.snippet.title).toBe('Weekly Live recap');
    expect(body.snippet.description).toContain('https://myfreeaiclass.com/?utm_source=youtube');
    expect(body.snippet.tags).toEqual(['ai', TAG]);
    expect(body.status.privacyStatus).toBe('private');
    expect(start.headers['X-Upload-Content-Length']).toBe(String(Buffer.from('video-bytes').length));
    expect(g.calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    // The receipt never carries the token.
    expect(JSON.stringify(r.requestMetadata)).not.toContain('fresh-token');
  });

  it('a retry that finds this job\'s video already on the channel reuses it and uploads nothing', async () => {
    const g = fakeGoogle({ existingTags: ['ai', TAG] });
    const r = await adapter(g.http).publish(payload(), 'idem-1');
    expect(r.externalId).toBe('old1');
    expect(r.requestMetadata.reused_existing_upload).toBe(true);
    expect(g.calls.some((c) => c.method === 'POST' || c.method === 'PUT')).toBe(false);
  });

  it('running the same job twice produces one upload (idempotency)', async () => {
    const g = fakeGoogle();
    await adapter(g.http).publish(payload(), 'idem-1');
    // Second run: the channel now shows the tagged video.
    const g2 = fakeGoogle({ existingTags: [TAG] });
    const again = await adapter(g2.http).publish(payload(), 'idem-1');
    expect(again.requestMetadata.reused_existing_upload).toBe(true);
    expect(g2.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('quota exhaustion is TRANSIENT, so the worker retries instead of dead-lettering', async () => {
    const g = fakeGoogle({ session: { status: 403, headers: {}, body: { error: { message: 'quota', errors: [{ reason: 'quotaExceeded' }] } } } });
    const err = await adapter(g.http).publish(payload(), 'i').catch((e) => e);
    expect(err).toBeInstanceOf(ProviderPublishError);
    expect(err.permanent).toBe(false);
    expect(err.providerCode).toBe('quotaExceeded');
  });

  it('a 401 is PERMANENT and says to reconnect', async () => {
    const g = fakeGoogle({ session: { status: 401, headers: {}, body: { error: { message: 'Invalid Credentials' } } } });
    const err = await adapter(g.http).publish(payload(), 'i').catch((e) => e);
    expect(err.permanent).toBe(true);
    expect(err.providerCode).toBe('auth_failed');
    expect(err.message).toMatch(/Reconnect/);
  });

  it('a 5xx on the byte transfer is TRANSIENT', async () => {
    const g = fakeGoogle({ put: { status: 503, headers: {}, body: { message: 'backend error' } } });
    const err = await adapter(g.http).publish(payload(), 'i').catch((e) => e);
    expect(err.permanent).toBe(false);
  });

  it('a finished upload with no video id is TRANSIENT, so the retry\'s duplicate check can find it', async () => {
    const g = fakeGoogle({ put: { status: 200, headers: {}, body: {} } });
    const err = await adapter(g.http).publish(payload(), 'i').catch((e) => e);
    expect(err.permanent).toBe(false);
    expect(err.providerCode).toBe('no_video_id');
  });

  it('no upload URL from Google is TRANSIENT', async () => {
    const g = fakeGoogle({ session: { status: 200, headers: {}, body: '' } });
    const err = await adapter(g.http).publish(payload(), 'i').catch((e) => e);
    expect(err.providerCode).toBe('no_upload_url');
    expect(err.permanent).toBe(false);
  });

  it('refuses with no connected account, before any network call', async () => {
    const g = fakeGoogle();
    const err = await adapter(g.http).publish(payload({ accountId: null }), 'i').catch((e) => e);
    expect(err.providerCode).toBe('no_account');
    expect(g.calls).toHaveLength(0);
  });

  it('an unreadable video file is PERMANENT and makes no upload', async () => {
    const g = fakeGoogle();
    const a = new YoutubeAdapter({ getToken: async () => 't', readMedia: async () => { throw new Error('hash mismatch'); }, http: g.http, clock: () => NOW });
    const err = await a.publish(payload(), 'i').catch((e) => e);
    expect(err.providerCode).toBe('media_unreadable');
    expect(err.permanent).toBe(true);
    expect(g.calls.some((c) => c.method === 'PUT')).toBe(false);
  });
});

describe('YoutubeAdapter.validate', () => {
  const v = (p: PublishPayload) => adapter(fakeGoogle().http).validate(p);

  it('accepts one MP4 with a title', async () => {
    expect(await v(payload())).toEqual({ ok: true });
  });

  it('refuses a post with no video, two videos, or an image', async () => {
    for (const media of [
      [],
      [payload().media[0], { ...payload().media[0], ref: 'media/b/two.mp4' }],
      [{ ref: 'media/b/x.png', mimeType: 'image/png', altText: 'x', byteSize: 10 }],
    ]) {
      const r = await v(payload({ media, mediaRefs: media.map((m) => m.ref) }));
      expect(r.ok).toBe(false);
    }
  });

  it('refuses a missing title, an over-long title, and angle brackets', async () => {
    const empty = await v(payload({ youtube: youtubeVideoMeta('', {}, {}) }));
    expect(empty.ok).toBe(false);
    const long = await v(payload({ youtube: youtubeVideoMeta('x'.repeat(101), {}, {}) }));
    expect(long.ok).toBe(false);
    const html = await v(payload({ youtube: youtubeVideoMeta('<b>Live</b>', {}, {}) }));
    expect(html.ok).toBe(false);
  });

  it('refuses a payload whose YouTube metadata was never resolved', async () => {
    const r = await v(payload({ youtube: null }));
    expect(r.ok).toBe(false);
  });

  it('counts the job tag toward the 500-character tag limit', async () => {
    const tags = ['a'.repeat(250), 'b'.repeat(240)]; // 491 with the comma: fits alone, not with the job tag
    const r = await v(payload({ youtube: youtubeVideoMeta('T', { youtube: { tags } }, {}) }));
    expect(r.ok).toBe(false);
  });
});

describe('youtubeVideoMeta', () => {
  it('forces private until the audit passes, and records that it did', () => {
    const m = youtubeVideoMeta('T', { youtube: { privacy: 'public' } }, {});
    expect(m.privacy).toBe('private');
    expect(m.privacyForced).toBe(true);
  });

  it('honours the operator\'s privacy once YOUTUBE_API_AUDITED=true', () => {
    const m = youtubeVideoMeta('T', { youtube: { privacy: 'unlisted' } }, { YOUTUBE_API_AUDITED: 'true' });
    expect(m.privacy).toBe('unlisted');
    expect(m.privacyForced).toBe(false);
  });

  it('a variant title wins over the item title; a junk blob falls back field by field', () => {
    expect(youtubeVideoMeta('Item', { youtube: { title: 'Variant' } }, {}).title).toBe('Variant');
    const junk = youtubeVideoMeta('Item', { youtube: { title: 42, tags: 'nope', privacy: 'secret' } } as any, {});
    expect(junk).toMatchObject({ title: 'Item', tags: [], privacy: 'private', privacyForced: false, categoryId: '27', madeForKids: false });
  });
});
