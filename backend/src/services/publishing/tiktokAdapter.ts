import {
  AdapterUnsupportedError,
  ProviderPublishError,
  type ConnectInput,
  type ConnectionResult,
  type DateRange,
  type MetricPage,
  type PublicationState,
  type PublishPayload,
  type PublishReceipt,
  type SocialProviderAdapter,
  type ValidationResult,
} from './socialProviderAdapter';
import { getProviderCapabilities, type ProviderCapabilities, type ProviderKey } from './providerCapabilities';
import { assemblePostText } from './postText';
import { creatorInfo, fetchStatus, initPost, uploadChunks, type PostStatus } from './tiktokApi';
import { resolvePrivacy, tiktokAudited, TIKTOK_UPLOAD_WINDOW_MS, waitForPublish, type TiktokPrivacy } from './tiktokPost';
import type { PublishLedger } from './publishLedger';
import type { SocialHttp } from './socialHttp';

/**
 * tiktokAdapter - Direct Post of one video to a connected TikTok account (Content Posting API v2).
 *
 * Sequence: creator_info (privacy options, max duration) -> init with FILE_UPLOAD -> ledger the
 * publish id -> PUT the bytes in chunks -> poll status until PUBLISH_COMPLETE.
 *
 * What differs from YouTube:
 *   - TOKEN: TikTok access tokens live 24 hours; `getToken` is the refreshing getter
 *     (marketing/tiktokToken), which stores the replacement refresh token when TikTok issues one.
 *   - PRIVACY: SELF_ONLY until `TIKTOK_API_AUDITED=true` (tiktokPost.resolvePrivacy); the receipt
 *     records `privacy_forced_private`.
 *   - IDEMPOTENCY: the publish id is ledgered BEFORE any byte is sent. An init without an upload
 *     posts nothing, so a lost init is safe to repeat; once bytes may have gone, a retry asks
 *     TikTok about the ledgered publish id instead of posting again:
 *       PUBLISH_COMPLETE -> the receipt, nothing posted
 *       FAILED, or still "uploading" past the one-hour upload window -> a fresh post is safe
 *       processing -> keep polling the same publish id
 *
 * NOT HERE, deliberately: photo posts (refused in validate), `connect`, `refreshCredential`,
 * metrics.
 */

export const TIKTOK_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
/** TikTok captions are at most 2,200 UTF-16 code units, which is what `string.length` counts. */
export const TIKTOK_CAPTION_MAX = 2200;

export interface TiktokAdapterOptions {
  getToken: (accountId: string) => Promise<string>;
  readMedia: (ref: string) => Promise<Buffer>;
  http: SocialHttp;
  ledger: PublishLedger;
  clock?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
}

export class TiktokAdapter implements SocialProviderAdapter {
  readonly provider: ProviderKey = 'tiktok';

  private readonly opts: TiktokAdapterOptions;

  private readonly clock: () => Date;

  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: TiktokAdapterOptions) {
    this.opts = opts;
    this.clock = opts.clock ?? (() => new Date());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async connect(_input: ConnectInput): Promise<ConnectionResult> {
    throw new AdapterUnsupportedError('Connect a TikTok account from the Brands page; this adapter only publishes', this.provider);
  }

  async refreshCredential(_accountId: string): Promise<void> {
    throw new AdapterUnsupportedError('TikTok tokens are refreshed automatically before each post; there is no separate refresh step', this.provider);
  }

  async capabilities(_accountId: string): Promise<ProviderCapabilities> {
    return getProviderCapabilities(this.provider);
  }

  async validate(content: PublishPayload): Promise<ValidationResult> {
    const caps = getProviderCapabilities(this.provider);
    const reasons: string[] = [];
    const videos = content.media.filter((m) => m.mimeType.startsWith('video/'));
    if (content.poll) reasons.push('TikTok does not accept polls through the API.');
    if (content.media.some((m) => m.mimeType.startsWith('image/'))) {
      reasons.push('Photo posts to TikTok are not built yet; a TikTok post here is exactly one video. Post photos to TikTok by hand.');
    }
    if (videos.length !== 1 || content.media.length !== 1) {
      reasons.push(`A TikTok post is exactly one video; this post has ${videos.length} video(s) and ${content.media.length - videos.length} other attachment(s).`);
    }
    for (const v of videos) {
      if (!TIKTOK_VIDEO_MIME_TYPES.has(v.mimeType)) reasons.push(`TikTok upload here supports MP4, MOV or WebM; ${v.ref} is ${v.mimeType}.`);
      if (caps.video && v.byteSize != null && v.byteSize > caps.video.maxSizeMb * 1024 * 1024) reasons.push(`${v.ref} is larger than TikTok's ${caps.video.maxSizeMb} MB limit.`);
      if (caps.video && v.durationMs != null && v.durationMs > caps.video.maxDurationSec * 1000) {
        reasons.push(`${v.ref} runs ${Math.round(v.durationMs / 1000)} s; TikTok's limit is ${caps.video.maxDurationSec} s.`);
      }
    }
    const caption = assemblePostText(content);
    if (caption.length > TIKTOK_CAPTION_MAX) reasons.push(`TikTok captions are at most ${TIKTOK_CAPTION_MAX} characters; this one is ${caption.length}.`);
    return reasons.length === 0 ? { ok: true } : { ok: false, permanent: true, reasons };
  }

  async publish(content: PublishPayload, idempotencyKey: string): Promise<PublishReceipt> {
    if (!content.accountId) {
      throw new ProviderPublishError('No TikTok account is connected for this brand. Connect one on the Brands page.', true, 'no_account', null);
    }
    const checked = await this.validate(content);
    if (!checked.ok) throw new ProviderPublishError(checked.reasons.join(' '), true, 'validation_failed', null);

    const token = await this.opts.getToken(content.accountId);
    const prior = await this.opts.ledger.last(content.jobId);
    if (prior?.kind === 'created') {
      const resumed = await this.resume(token, prior.externalId, prior.at);
      if (resumed) {
        return this.receipt(prior.externalId, resumed, {
          username: typeof prior.detail.username === 'string' ? prior.detail.username : null,
          privacy: { level: String(prior.detail.privacy ?? 'unknown'), forcedPrivate: prior.detail.privacy_forced_private === true },
          reused: true, chunks: 0, bytes: 0, idempotencyKey,
        });
      }
    }
    return this.postFresh(content, token, idempotencyKey);
  }

  /** The prior publish's final status if it published (or does now), or null when a fresh post is safe. */
  private async resume(token: string, publishId: string, at: string): Promise<PostStatus | null> {
    let st: PostStatus;
    try {
      st = await fetchStatus(this.opts.http, token, publishId);
    } catch (err) {
      if (err instanceof ProviderPublishError && err.providerCode === 'invalid_publish_id') return null;
      throw err;
    }
    if (st.status === 'PUBLISH_COMPLETE') return st;
    if (st.status === 'FAILED') return null;
    const age = this.clock().getTime() - Date.parse(at);
    if (st.status === 'PROCESSING_UPLOAD' && age > TIKTOK_UPLOAD_WINDOW_MS) return null;
    return waitForPublish(this.opts.http, token, publishId, this.sleep);
  }

  private async postFresh(content: PublishPayload, token: string, idempotencyKey: string): Promise<PublishReceipt> {
    const video = content.media[0];
    const [creator, bytes] = await Promise.all([
      creatorInfo(this.opts.http, token),
      this.opts.readMedia(video.ref).catch((err: unknown) => {
        throw new ProviderPublishError(`The video ${video.ref} could not be read (${(err as Error)?.message ?? 'unknown error'}).`, true, 'media_unreadable', null);
      }),
    ]);
    if (creator.maxDurationSec != null && video.durationMs != null && video.durationMs > creator.maxDurationSec * 1000) {
      throw new ProviderPublishError(`${video.ref} runs ${Math.round(video.durationMs / 1000)} s; this TikTok account may post at most ${creator.maxDurationSec} s.`, true, 'tiktok_video_too_long', null);
    }
    const privacy = resolvePrivacy(creator.privacyOptions, tiktokAudited(this.opts.env));
    const { publishId, uploadUrl } = await initPost(this.opts.http, token, {
      caption: assemblePostText(content),
      privacyLevel: privacy.level,
      videoSize: bytes.length,
      brandContent: content.disclosureText !== null && content.disclosureText.trim() !== '',
    });
    // Strict, not quiet: if the publish id cannot be remembered, no byte is sent, so nothing can post.
    await this.opts.ledger.record(content.jobId, this.provider, {
      kind: 'created',
      externalId: publishId,
      detail: { username: creator.username, privacy: privacy.level, privacy_forced_private: privacy.forcedPrivate },
    });
    const chunks = await uploadChunks(this.opts.http, uploadUrl, bytes, video.mimeType);
    const st = await waitForPublish(this.opts.http, token, publishId, this.sleep);
    return this.receipt(publishId, st, { username: creator.username, privacy, reused: false, chunks, bytes: bytes.length, idempotencyKey });
  }

  private receipt(publishId: string, st: PostStatus, how: {
    username: string | null; privacy: TiktokPrivacy; reused: boolean; chunks: number; bytes: number; idempotencyKey: string;
  }): PublishReceipt {
    // A SELF_ONLY post has no public post id; the publish id is then the only stable handle.
    const postId = st.postIds[0] ?? null;
    return {
      externalId: postId ?? publishId,
      permalink: postId && how.username ? `https://www.tiktok.com/@${how.username}/video/${postId}` : null,
      publishedAt: this.clock().toISOString(),
      mode: 'live',
      httpStatus: how.reused ? null : 200,
      providerCode: null,
      requestMetadata: {
        provider: this.provider,
        publish_id: publishId,
        reused_prior_post: how.reused,
        privacy: how.privacy.level,
        privacy_forced_private: how.privacy.forcedPrivate,
        chunks: how.chunks,
        bytes: how.bytes,
        idempotency_key: how.idempotencyKey,
      },
    };
  }

  async getPublication(externalId: string): Promise<PublicationState> {
    return { externalId, status: 'unknown', checkedAt: this.clock().toISOString() };
  }

  async fetchOrganicMetrics(_range: DateRange, _cursor?: string): Promise<MetricPage> {
    throw new AdapterUnsupportedError('TikTok metrics are not implemented', this.provider);
  }
}
