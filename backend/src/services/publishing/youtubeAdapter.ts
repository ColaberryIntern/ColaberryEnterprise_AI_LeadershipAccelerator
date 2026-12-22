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
import { youtubeMetaProblems } from './youtubeMeta';
import { jobTagFor, uploadVideo } from './youtubeUpload';
import type { YoutubeHttp } from './youtubeHttp';

/**
 * youtubeAdapter - uploads one video to a connected YouTube channel.
 *
 * Shape mirrors metaAdapter. What differs:
 *   - MEDIA: YouTube takes bytes (resumable upload), so this adapter gets `readMedia`, not a URL.
 *   - TOKEN: Google access tokens live one hour. `getToken` here is the REFRESHING getter
 *     (marketing/youtubeToken), so every publish starts with a token that is good for minutes,
 *     not one that died 59 minutes after the channel was connected.
 *   - TEXT: the post copy (plus tracked link and disclosure) becomes the video DESCRIPTION; the
 *     title comes from `payload.youtube`, resolved by youtubeMeta.
 *   - PRIVACY: whatever youtubeMeta resolved, which is `private` until the API audit has passed.
 *     The receipt records the privacy YouTube actually reported back.
 *
 * NOT HERE, deliberately: `connect` (the OAuth flow in services/marketing/oauth owns it),
 * `refreshCredential` (the token getter refreshes on demand, so a separate call would be a second
 * path to the same rows), and metrics (refused rather than answered with an empty page that
 * would read as zero views).
 */

/** Containers YouTube ingests that the media library also stores. */
export const YOUTUBE_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);

export interface YoutubeAdapterOptions {
  /** A token valid now; refreshes when the stored one is expired. Resolved per call, never held. */
  getToken: (accountId: string) => Promise<string>;
  readMedia: (ref: string) => Promise<Buffer>;
  http: YoutubeHttp;
  clock?: () => Date;
}

export class YoutubeAdapter implements SocialProviderAdapter {
  readonly provider: ProviderKey = 'youtube';

  private readonly opts: YoutubeAdapterOptions;

  private readonly clock: () => Date;

  constructor(opts: YoutubeAdapterOptions) {
    this.opts = opts;
    this.clock = opts.clock ?? (() => new Date());
  }

  async connect(_input: ConnectInput): Promise<ConnectionResult> {
    throw new AdapterUnsupportedError('Connect a YouTube channel from the Brands page; this adapter only publishes', this.provider);
  }

  async refreshCredential(_accountId: string): Promise<void> {
    throw new AdapterUnsupportedError('YouTube tokens are refreshed automatically before each upload; there is no separate refresh step', this.provider);
  }

  async capabilities(_accountId: string): Promise<ProviderCapabilities> {
    return getProviderCapabilities(this.provider);
  }

  async validate(content: PublishPayload): Promise<ValidationResult> {
    const caps = getProviderCapabilities(this.provider);
    const reasons: string[] = [];
    const videos = content.media.filter((m) => m.mimeType.startsWith('video/'));

    if (content.poll) reasons.push('YouTube does not accept polls through the API.');
    if (videos.length !== 1 || content.media.length !== 1) {
      reasons.push(`A YouTube post is exactly one video; this post has ${videos.length} video(s) and ${content.media.length - videos.length} other attachment(s).`);
    }
    for (const v of videos) {
      if (!YOUTUBE_VIDEO_MIME_TYPES.has(v.mimeType)) reasons.push(`YouTube upload here supports MP4, MOV or WebM; ${v.ref} is ${v.mimeType}.`);
      if (caps.video && v.durationMs != null && v.durationMs > caps.video.maxDurationSec * 1000) {
        reasons.push(`${v.ref} runs ${Math.round(v.durationMs / 1000)} s; YouTube's limit for this channel is ${caps.video.maxDurationSec} s.`);
      }
    }
    if (!content.youtube) {
      reasons.push('The YouTube title and privacy were not resolved for this post.');
    } else {
      // The job tag rides along with the operator's tags, so it counts toward the 500-char limit.
      const withJobTag = { ...content.youtube, tags: [...content.youtube.tags, jobTagFor(content.jobId)] };
      reasons.push(...youtubeMetaProblems(withJobTag, assemblePostText(content)));
    }
    return reasons.length === 0 ? { ok: true } : { ok: false, permanent: true, reasons };
  }

  async publish(content: PublishPayload, idempotencyKey: string): Promise<PublishReceipt> {
    if (!content.accountId) {
      throw new ProviderPublishError('No YouTube channel is connected for this brand. Connect one on the Brands page.', true, 'no_account', null);
    }
    const checked = await this.validate(content);
    if (!checked.ok) throw new ProviderPublishError(checked.reasons.join(' '), true, 'validation_failed', null);

    const video = content.media[0];
    const [token, bytes] = await Promise.all([
      this.opts.getToken(content.accountId),
      this.opts.readMedia(video.ref).catch((err: unknown) => {
        throw new ProviderPublishError(`The video ${video.ref} could not be read (${(err as Error)?.message ?? 'unknown error'}).`, true, 'media_unreadable', null);
      }),
    ]);
    const description = assemblePostText(content);
    const meta = content.youtube!;
    const jobTag = jobTagFor(content.jobId);
    const result = await uploadVideo(this.opts.http, { token, meta, description, jobTag, bytes, mimeType: video.mimeType });

    return {
      externalId: result.videoId,
      permalink: `https://www.youtube.com/watch?v=${result.videoId}`,
      publishedAt: this.clock().toISOString(),
      mode: 'live',
      httpStatus: 200,
      providerCode: null,
      requestMetadata: {
        provider: this.provider,
        steps: result.steps,
        reused_existing_upload: result.reused,
        privacy: result.privacy,
        privacy_forced_private: meta.privacyForced,
        bytes: bytes.length,
        description_chars: description.length,
        job_tag: jobTag,
        idempotency_key: idempotencyKey,
      },
    };
  }

  async getPublication(externalId: string): Promise<PublicationState> {
    // Reading a video back needs the channel's token; this adapter is given one per ACCOUNT, not
    // per video id. 'unknown' is the honest answer.
    return { externalId, status: 'unknown', checkedAt: this.clock().toISOString() };
  }

  async fetchOrganicMetrics(_range: DateRange, _cursor?: string): Promise<MetricPage> {
    throw new AdapterUnsupportedError('YouTube metrics are not implemented', this.provider);
  }
}
