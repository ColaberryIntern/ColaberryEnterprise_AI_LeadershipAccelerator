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
import { classifyX, createPost, uploadImage } from './xApi';
import { X_MAX_WEIGHTED, xPollProblems, xPostText, xWeightedLength } from './xText';
import { recordQuietly, type PublishLedger } from './publishLedger';
import { SocialTransportError, type SocialHttp } from './socialHttp';

/**
 * xAdapter - posts text, up to four images, or a poll to a connected X account (API v2).
 *
 * Shape mirrors youtubeAdapter. What differs:
 *   - TOKEN: X access tokens live two hours; `getToken` is the refreshing getter
 *     (marketing/xToken), which also stores the rotated refresh token X issues on every renewal.
 *   - IDEMPOTENCY: X takes no idempotency key and searching the account costs money per read, so
 *     the adapter keeps a ledger of its own attempts per job (publishLedger). A job that already
 *     created a post returns that post; a job whose last create call never answered is refused,
 *     permanently, with "check the account", rather than guessed at.
 *   - COST: every post spends prepaid credits (about $0.015, $0.20 with a link, per the connector
 *     note checked 2026-09-18). Running out is a permanent `x_credits_exhausted`, not a retry.
 *
 * NOT HERE, deliberately: video (needs X's chunked upload; refused in validate with a reason),
 * threads (one post per job), `connect`, `refreshCredential`, metrics. Same reasons as YouTube.
 */

export const X_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export interface XAdapterOptions {
  /** A token valid now; refreshes when the stored one is expired. Resolved per call, never held. */
  getToken: (accountId: string) => Promise<string>;
  readMedia: (ref: string) => Promise<Buffer>;
  http: SocialHttp;
  ledger: PublishLedger;
  clock?: () => Date;
}

export class XAdapter implements SocialProviderAdapter {
  readonly provider: ProviderKey = 'x';

  private readonly opts: XAdapterOptions;

  private readonly clock: () => Date;

  constructor(opts: XAdapterOptions) {
    this.opts = opts;
    this.clock = opts.clock ?? (() => new Date());
  }

  async connect(_input: ConnectInput): Promise<ConnectionResult> {
    throw new AdapterUnsupportedError('Connect an X account from the Brands page; this adapter only publishes', this.provider);
  }

  async refreshCredential(_accountId: string): Promise<void> {
    throw new AdapterUnsupportedError('X tokens are refreshed automatically before each post; there is no separate refresh step', this.provider);
  }

  async capabilities(_accountId: string): Promise<ProviderCapabilities> {
    return getProviderCapabilities(this.provider);
  }

  async validate(content: PublishPayload): Promise<ValidationResult> {
    const caps = getProviderCapabilities(this.provider);
    const reasons: string[] = [];
    const text = xPostText(content);
    const maxImages = caps.image?.maxPerPost ?? 4;
    const maxBytes = (caps.image?.maxSizeMb ?? 5) * 1024 * 1024;

    if (text === '' && content.media.length === 0) reasons.push('An X post needs text, an image, or both.');
    const weighted = xWeightedLength(text);
    if (weighted > X_MAX_WEIGHTED) reasons.push(`X posts are at most ${X_MAX_WEIGHTED} characters (links count as 23); this one counts ${weighted}.`);
    if (content.media.some((m) => m.mimeType.startsWith('video/'))) {
      reasons.push('Video posts to X are not built yet (X needs a chunked video upload). Post the video to X by hand, or remove it.');
    }
    for (const m of content.media) {
      if (m.mimeType.startsWith('video/')) continue;
      if (!X_IMAGE_MIME_TYPES.has(m.mimeType)) reasons.push(`X takes JPEG, PNG, WebP or GIF images; ${m.ref} is ${m.mimeType}.`);
      if (m.byteSize != null && m.byteSize > maxBytes) reasons.push(`X images are at most ${caps.image?.maxSizeMb ?? 5} MB; ${m.ref} is ${(m.byteSize / 1048576).toFixed(1)} MB.`);
    }
    if (content.media.length > maxImages) reasons.push(`An X post carries at most ${maxImages} images; this one has ${content.media.length}.`);
    if (content.poll) {
      if (content.media.length > 0) reasons.push('An X post can be a poll or carry images, not both.');
      reasons.push(...xPollProblems(content.poll));
    }
    return reasons.length === 0 ? { ok: true } : { ok: false, permanent: true, reasons };
  }

  async publish(content: PublishPayload, idempotencyKey: string): Promise<PublishReceipt> {
    if (!content.accountId) {
      throw new ProviderPublishError('No X account is connected for this brand. Connect one on the Brands page.', true, 'no_account', null);
    }
    const checked = await this.validate(content);
    if (!checked.ok) throw new ProviderPublishError(checked.reasons.join(' '), true, 'validation_failed', null);

    const { ledger } = this.opts;
    const prior = await ledger.last(content.jobId);
    if (prior?.kind === 'created') return this.receipt(prior.externalId, content, idempotencyKey, { reused: true, mediaCount: 0 });
    if (prior?.kind === 'started') throw unknownOutcome(`An earlier attempt at ${prior.at} sent this post to X and never heard back.`);

    const token = await this.opts.getToken(content.accountId);
    const mediaIds: string[] = [];
    for (const m of content.media) {
      const bytes = await this.opts.readMedia(m.ref).catch((err: unknown) => {
        throw new ProviderPublishError(`The image ${m.ref} could not be read (${(err as Error)?.message ?? 'unknown error'}).`, true, 'media_unreadable', null);
      });
      mediaIds.push(await uploadImage(this.opts.http, token, bytes, m.mimeType));
    }

    const poll = content.poll ? { options: content.poll.options, durationMinutes: content.poll.durationDays * 24 * 60 } : null;
    await ledger.record(content.jobId, this.provider, { kind: 'started' });
    let res;
    try {
      res = await createPost(this.opts.http, token, { text: xPostText(content), mediaIds, poll });
    } catch (err) {
      if (err instanceof SocialTransportError) throw unknownOutcome(err.message);
      throw err;
    }
    if (res.status >= 400) {
      await recordQuietly(ledger, content.jobId, this.provider, { kind: 'rejected' });
      throw classifyX(res, 'the post');
    }
    const id = (res.body as any)?.data?.id;
    if (typeof id !== 'string' || id === '') {
      // The post may well exist. Retrying would duplicate it; the lone `started` mark makes any
      // retry refuse too, so a person reconciles it.
      throw new ProviderPublishError('X accepted the post but returned no post id, so it cannot be recorded. Check the account before retrying: the post may exist.', true, 'x_missing_post_id', res.status);
    }
    await recordQuietly(ledger, content.jobId, this.provider, { kind: 'created', externalId: id });
    return this.receipt(id, content, idempotencyKey, { reused: false, mediaCount: mediaIds.length });
  }

  private receipt(id: string, content: PublishPayload, idempotencyKey: string, how: { reused: boolean; mediaCount: number }): PublishReceipt {
    const text = xPostText(content);
    return {
      externalId: id,
      permalink: `https://x.com/i/web/status/${id}`,
      publishedAt: this.clock().toISOString(),
      mode: 'live',
      httpStatus: how.reused ? null : 201,
      providerCode: null,
      // Sanitized by construction: counts and flags, never the token and never the body.
      requestMetadata: {
        provider: this.provider,
        reused_prior_post: how.reused,
        media_count: how.mediaCount,
        has_poll: content.poll !== null,
        has_link: /https?:\/\//.test(text),
        weighted_chars: xWeightedLength(text),
        idempotency_key: idempotencyKey,
      },
    };
  }

  async getPublication(externalId: string): Promise<PublicationState> {
    // Reading a post back costs a paid read and needs an account token; 'unknown' is honest.
    return { externalId, status: 'unknown', checkedAt: this.clock().toISOString() };
  }

  async fetchOrganicMetrics(_range: DateRange, _cursor?: string): Promise<MetricPage> {
    throw new AdapterUnsupportedError('X metrics are not implemented', this.provider);
  }
}

function unknownOutcome(why: string): ProviderPublishError {
  return new ProviderPublishError(
    `${why} The post may or may not be on X. Check the account: if it is not there, press Retry in the queue; if it is, cancel this job.`,
    true,
    'x_post_outcome_unknown',
    null,
  );
}
