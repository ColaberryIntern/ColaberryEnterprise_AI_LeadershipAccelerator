import { ContentItem, ContentVariant, ContentItemMedia, MediaAsset, ExternalPublication, PlatformDeliveryEvent, PublishingJob, TrackedLink } from '../../models';
import type { ContentItemStatus } from '../../models/ContentItem';
import { Op } from 'sequelize';
import { socialPostingBlocked } from '../socialPostingGuard';
import { holdPublishingJob, NOT_HELD_WHERE } from './publishingHold';
import { transition } from '../content/contentWorkflow';
import { isProviderKey, makeAdapterFactory, transportFromEnv, type AdapterFactory } from './adapterRegistry';
import { dueJobsWhere, nextRetryDelayMs, RUNNABLE_STATES, shouldDeadLetter, type PublishingJobState } from './publishingQueueQuery';
import { ProviderPublishError, type PublishPayload, type PublishReceipt, type SocialProviderAdapter } from './socialProviderAdapter';
import { pollFromMetadata } from '../content/pollSpec';
import { brandRetryDeadline } from '../content/brandSlotGuard';
import { youtubeVideoMeta } from './youtubeMeta';

/**
 * publishingWorker — takes due jobs off the queue, hands each to an adapter, records what
 * came back. Spec section 9's publishing requirements, in one place.
 *
 * THE KILL SWITCH IS CHECKED TWICE. Once before anything is claimed, and again immediately
 * before each external action. A batch that started under a green switch can outlive the
 * moment somebody flips it, and the second check is what makes "pause globally" mean now
 * rather than "after this batch". When it trips mid-batch the current job's claim is
 * held, attempts untouched. It routes through `socialPostingGuard.socialPostingBlocked()`, which
 * asks the shared strict reader (stop-guard plan X1): a settings read error counts as STOPPED,
 * and an injected `killSwitch` that throws is treated the same way (`haltNow`).
 *
 * NOTHING HELD RESUMES BY ITSELF (plan X5, design rule 4). Every due job the switch stops is
 * held for a person (publishingHold.ts): its item goes back to `approved` with the jobs
 * cancelled (release = Schedule / Publish now), or, where no legal transition exists, the job
 * carries a `kill_switch_hold` marker this worker's read skips (release = Retry).
 *
 * FAILURES ARE CLASSIFIED BEFORE THEY ARE RETRIED. `ProviderPublishError.permanent` (or a
 * permanent validation result) goes straight to the dead-letter state with its reason - a
 * validation or permission failure will fail identically on every retry and burning attempts
 * on it only delays the human who has to fix it. Everything else backs off exponentially with
 * jitter (T005's `nextRetryDelayMs`) until `max_attempts`, then dead-letters.
 *
 * A BRAND SLOT'S POST IS RETRIED NEAR ITS TIME ONLY (BE7.7, Ali 2026-12-15). Backoff runs up to
 * 6 hours, so a 7:45 AM post could otherwise go out in the afternoon. For an item on a brand
 * slot, `retryDeadline` is the slot's time plus the retry window: a retry that would land past
 * it dead-letters instead (`retry window closed`), and a retry that comes due past it (the
 * worker was down) is dead-lettered without being sent. The item then reads publish_failed,
 * and BrandMissedSlot tells the approver and points them at the queue to pick a new time.
 * Posts on no slot keep the usual backoff (deadline null).
 *
 * DUPLICATES ARE PREVENTED AT THREE LAYERS: the claim is an optimistic conditional update
 * (a second worker finds zero rows); the adapter is given the job's idempotency key; and the
 * publication row is `findOrCreate` on (provider, external_id), the unique index T005 put
 * there for exactly the ambiguous-timeout case.
 */

/** Statuses from which a job may publish. Anything else means the item moved on without its jobs. */
const PUBLISHABLE_STATUSES: readonly ContentItemStatus[] = ['scheduled', 'publishing', 'partially_published', 'publish_failed'];

export interface WorkerDeps {
  now: () => Date;
  killSwitch: () => Promise<boolean>;
  adapterFor: AdapterFactory;
  workerId: string;
  batchSize: number;
  random: () => number;
  /** Last moment an automatic retry may run for this item, or null for no limit (BE7.7). */
  retryDeadline: (itemId: string) => Promise<Date | null>;
}

export interface WorkerRunResult {
  halted: boolean;
  haltReason: string | null;
  claimed: number;
  published: number;
  failed: number;
  retried: number;
  deadLettered: number;
  skipped: number;
}

export function defaultWorkerDeps(overrides: Partial<WorkerDeps> = {}): WorkerDeps {
  return {
    now: () => new Date(),
    killSwitch: socialPostingBlocked,
    adapterFor: makeAdapterFactory(transportFromEnv()),
    workerId: `publishing-${process.pid}`,
    batchSize: 25,
    random: Math.random,
    retryDeadline: (itemId) => brandRetryDeadline(itemId),
    ...overrides,
  };
}

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, correlationId: string | null = null): void {
  const line = { timestamp: new Date().toISOString(), level, service: 'publishing-worker', event, correlation_id: correlationId, context };
  (level === 'error' ? console.error : console.log)(JSON.stringify(line));
}

async function recordEvent(job: PublishingJob, direction: 'request' | 'response' | 'internal', eventType: string, fields: {
  httpStatus?: number | null; providerCode?: string | null; message?: string | null; payload?: Record<string, unknown>;
}, now: Date): Promise<void> {
  await PlatformDeliveryEvent.create({
    publishing_job_id: job.id,
    provider: job.provider,
    direction,
    event_type: eventType,
    http_status: fields.httpStatus ?? null,
    provider_code: fields.providerCode ?? null,
    message: fields.message ? fields.message.slice(0, 1000) : null,
    payload_redacted: fields.payload ?? {},
    correlation_id: job.id,
    occurred_at: now,
  } as any);
}

async function buildPayload(job: PublishingJob, item: ContentItem, variant: ContentVariant | null): Promise<PublishPayload> {
  const links = await ContentItemMedia.findAll({ where: { content_item_id: item.id }, order: [['position', 'ASC']] });
  const media: PublishPayload['media'] = [];
  for (const m of links) {
    const asset = await MediaAsset.findByPk(m.media_asset_id);
    // A LINK ASSET HAS NO BYTES TO PUBLISH, and must not be dressed up as a file.
    //
    // `ref` below falls back to the asset id when the asset row is missing, which is deliberate
    // for THAT case: the adapter then fails loudly instead of the post publishing without its
    // image. A link asset is different - the row is present, `storage_key` is legitimately null,
    // and the same fallback would put a UUID into `ref`. A UUID cannot match KEY_PATTERN
    // (`mediaStore.ts:80`), so the consequences are real and provider-specific: LinkedIn turns it
    // into a permanent MediaUnreadable and dead-letters the job on the first attempt, while Meta
    // does not wrap MediaStoreError at all, so it is classified transient and burns all three
    // retries before dead-lettering. `adapter.validate` passes in both cases, so the external
    // call is attempted first. The operator is left reading "could not be read (Not a media
    // key.)" about a row that was never supposed to carry a key.
    //
    // Skipped with a loud structured log rather than silently: a post publishing without an
    // attachment someone chose is a content defect, and it has to be traceable to this line.
    if (asset && asset.kind === 'link') {
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        // 'publishing-worker', matching this module's log() helper one screen above. Two
        // service names for one module splits a log query later, and the whole point of this
        // line is that somebody can find it afterwards.
        service: 'publishing-worker',
        event: 'publish_media_skipped_link',
        outcome: 'partial',
        correlation_id: job.id,
        context: {
          content_item_id: item.id,
          media_asset_id: m.media_asset_id,
          provider: job.provider,
          reason: 'A link asset has no stored bytes and cannot be uploaded to a provider. '
            + 'Put the URL in the post body or the variant link_url instead of attaching it.',
        },
      }));
      continue;
    }
    media.push({
      ref: asset?.storage_key ?? m.media_asset_id,
      mimeType: asset?.mime_type ?? 'application/octet-stream',
      altText: asset?.alt_text ?? null,
      // BIGINT comes back from Postgres as a string; the contract says number.
      byteSize: asset?.byte_size == null ? null : Number(asset.byte_size),
      durationMs: asset?.duration_ms ?? null,
    });
  }
  return {
    jobId: job.id,
    provider: job.provider as PublishPayload['provider'],
    contentItemId: item.id,
    variantId: variant?.id ?? null,
    accountId: job.channel_account_id ?? null,
    text: variant?.body ?? item.canonical_body ?? '',
    mediaRefs: media.map((m) => m.ref),
    media,
    poll: item.content_type === 'poll' ? pollFromMetadata(item.metadata) : null,
    linkUrl: variant?.link_url ?? null,
    disclosureText: variant?.disclosure_text ?? null,
    scheduledFor: new Date(job.publish_at).toISOString(),
    contentRevision: job.content_revision,
    youtube: job.provider === 'youtube' ? youtubeVideoMeta(item.title, variant?.metadata) : null,
  };
}

async function permanentFailure(job: PublishingJob, message: string, errorClass: string, now: Date): Promise<void> {
  await job.update({
    state: 'failed' as PublishingJobState,
    attempts: job.attempts + 1,
    last_error: message.slice(0, 2000),
    last_error_class: errorClass,
    dead_lettered_at: now,
    dead_letter_reason: `permanent: ${errorClass}`.slice(0, 200),
    claimed_by: null,
  });
  await recordEvent(job, 'internal', 'publish_failed_permanent', { message, providerCode: errorClass }, now);
}

/** BE7.7: stop retrying a brand slot's post once its retry window has closed. */
async function closeRetryWindow(job: PublishingJob, message: string, errorClass: string, attempts: number, now: Date, deadline: Date): Promise<'deadLettered'> {
  await job.update({
    state: 'dead_lettered' as PublishingJobState, attempts, last_error: message.slice(0, 2000), last_error_class: errorClass,
    dead_lettered_at: now, dead_letter_reason: `retry window closed: ${errorClass}`.slice(0, 200), claimed_by: null, next_retry_at: null,
  });
  await recordEvent(job, 'internal', 'publish_retry_window_closed', { message, providerCode: errorClass, payload: { attempt: attempts, deadline: deadline.toISOString() } }, now);
  return 'deadLettered';
}

async function transientFailure(job: PublishingJob, message: string, errorClass: string, now: Date, random: () => number, deadline: Date | null): Promise<'retried' | 'deadLettered'> {
  const attempts = job.attempts + 1;
  if (shouldDeadLetter({ attempts, max_attempts: job.max_attempts })) {
    await job.update({
      state: 'dead_lettered' as PublishingJobState, attempts, last_error: message.slice(0, 2000), last_error_class: errorClass,
      dead_lettered_at: now, dead_letter_reason: `exhausted ${attempts} attempts: ${errorClass}`.slice(0, 200), claimed_by: null,
    });
    await recordEvent(job, 'internal', 'publish_dead_lettered', { message, providerCode: errorClass }, now);
    return 'deadLettered';
  }
  const delay = nextRetryDelayMs(attempts, random);
  // BE7.7: a retry that would land after a brand slot's retry window is not scheduled.
  if (deadline && now.getTime() + delay > deadline.getTime()) return closeRetryWindow(job, message, errorClass, attempts, now, deadline);
  await job.update({
    state: 'retrying' as PublishingJobState, attempts, last_error: message.slice(0, 2000), last_error_class: errorClass,
    next_retry_at: new Date(now.getTime() + delay), claimed_by: null,
  });
  await recordEvent(job, 'internal', 'publish_retry_scheduled', { message, providerCode: errorClass, payload: { delay_ms: delay, attempt: attempts } }, now);
  return 'retried';
}

/** After a job settles, derive the item's status from ALL its jobs for this occurrence. */
export async function reconcileItemStatus(itemId: string, occurrence: string, now: Date): Promise<ContentItemStatus | null> {
  const item = await ContentItem.findByPk(itemId);
  if (!item) return null;
  const jobs = await PublishingJob.findAll({ where: { content_item_id: itemId, scheduled_occurrence: occurrence } });
  if (jobs.length === 0) return item.status;
  const states = jobs.map((j) => j.state as PublishingJobState);
  const done = (s: PublishingJobState) => s === 'published' || s === 'failed' || s === 'dead_lettered' || s === 'cancelled';
  if (!states.every(done)) return item.status; // still in flight
  // A handoff receipt is a job done and a post NOT yet live. The item stays `publishing`
  // until a person completes the handoff (publishingReceiptService re-runs this).
  const pendingHandoffs = await ExternalPublication.count({ where: { content_item_id: itemId, current_status: 'handoff_pending' } });
  if (pendingHandoffs > 0) return item.status;
  const published = states.filter((s) => s === 'published').length;
  const target: ContentItemStatus = published === states.length ? 'published' : published === 0 ? 'publish_failed' : 'partially_published';
  if (item.status === target) return target;
  const r = transition(item.status, target);
  if (!r.ok) {
    log('warn', 'reconcile_illegal_transition', { from: item.status, to: target, reason: r.reason }, itemId);
    return item.status;
  }
  await item.update(target === 'published' ? { status: target, published_at: now } : { status: target });
  return target;
}

async function markPublishing(item: ContentItem): Promise<void> {
  if (item.status === 'scheduled' || item.status === 'partially_published' || item.status === 'publish_failed') {
    const r = transition(item.status, 'publishing');
    if (r.ok) await item.update({ status: 'publishing' });
  }
}

async function publishOne(job: PublishingJob, adapter: SocialProviderAdapter, deps: WorkerDeps): Promise<'published' | 'failed' | 'retried' | 'deadLettered'> {
  const now = deps.now();
  const item = await ContentItem.findByPk(job.content_item_id);
  if (!item) {
    await permanentFailure(job, 'Content item no longer exists.', 'MissingContent', now);
    return 'failed';
  }
  // Three guards before anything leaves. recordEdit cancels queued jobs when approved copy is
  // edited, and only schedule/publishNow create jobs (both refuse an unapproved item), so these
  // should never fire - which is exactly why they exist: the worker is the last line before an
  // external action, and it does not trust the path that led here.
  if (job.content_revision !== (item.revision ?? 1)) {
    await permanentFailure(job, `Content changed since this job was queued (revision ${job.content_revision} -> ${item.revision}). Re-schedule the current revision.`, 'StaleRevision', now);
    return 'failed';
  }
  if (!PUBLISHABLE_STATUSES.includes(item.status)) {
    await permanentFailure(job, `Item is ${item.status}, not publishable.`, 'ItemNotPublishable', now);
    return 'failed';
  }
  // BE2.4: a person's approval of this item, or nothing goes out (brandDryRunPublish.test.ts).
  if (!item.human_approved) {
    await permanentFailure(job, 'No reviewer has approved this item. Send it for approval, then schedule it again.', 'NotApproved', now);
    return 'failed';
  }
  // BE7.7: a retry that comes due after a brand slot's retry window (the worker was down, or
  // slow) is not sent late. A first attempt is never stopped here: its time is the slot's time.
  // A lookup that fails is never read as "no deadline" (that would allow a late send) and does not strand the
  // claimed job (nothing reclaims one) while the database still answers writes: nothing is sent, and the job takes the
  // usual bounded backoff (in a full outage those writes fail too and the job stays claimed, as any write would). When its
  // attempts run out it dead-letters, the item reads publish_failed and Ali gets the "Did not post" email.
  let deadline: Date | null;
  try {
    deadline = await deps.retryDeadline(item.id);
  } catch (err) {
    const message = `Could not read the slot's retry window, so nothing was sent: ${String((err as Error)?.message ?? err)}`;
    log('error', 'publish_retry_deadline_unavailable', { error_class: 'RetryDeadlineUnavailable', message }, job.id);
    // Mark the item publishing as a real attempt does, so a dead-letter can settle it to publish_failed
    // (scheduled -> publish_failed is not a legal move, and the "Did not post" email reads that status).
    await markPublishing(item);
    return transientFailure(job, message, 'RetryDeadlineUnavailable', now, deps.random, null);
  }
  if (deadline && job.attempts > 0 && now.getTime() > deadline.getTime()) {
    return closeRetryWindow(job, job.last_error ?? 'Retry came due after the retry window.', job.last_error_class ?? 'RetryWindowClosed', job.attempts, now, deadline);
  }

  const variant = job.content_variant_id ? await ContentVariant.findByPk(job.content_variant_id) : null;

  await markPublishing(item);
  await job.update({ state: 'publishing' as PublishingJobState });

  const payload = await buildPayload(job, item, variant);
  await recordEvent(job, 'request', 'publish_attempt', { payload: { attempt: job.attempts + 1, text_chars: payload.text.length, media_count: payload.mediaRefs.length, has_link: payload.linkUrl !== null } }, now);

  const verdict = await adapter.validate(payload);
  if (!verdict.ok) {
    const message = verdict.reasons.join(' ');
    if (verdict.permanent) { await permanentFailure(job, message, 'ProviderValidationError', now); return 'failed'; }
    return transientFailure(job, message, 'ProviderValidationError', now, deps.random, deadline);
  }

  let receipt: PublishReceipt;
  try {
    receipt = await adapter.publish(payload, job.idempotency_key);
  } catch (err) {
    const e = err as Error & { permanent?: boolean; providerCode?: string | null; httpStatus?: number | null };
    const errorClass = err instanceof ProviderPublishError ? (e.providerCode ?? e.name) : (e?.name ?? 'Error');
    await recordEvent(job, 'response', 'publish_error', { httpStatus: e?.httpStatus ?? null, providerCode: e?.providerCode ?? null, message: String(e?.message ?? err) }, now);
    if (err instanceof ProviderPublishError && err.permanent) { await permanentFailure(job, err.message, errorClass, now); return 'failed'; }
    return transientFailure(job, String(e?.message ?? err), errorClass, now, deps.random, deadline);
  }

  await settlePublished(job, receipt, variant, now);
  return 'published';
}

/** After the provider accepted the post: record it once (reconciling a retry that already landed), make its short
 * link live, and mark the job published. Split out of publishOne to keep it under the 100-line ceiling. */
async function settlePublished(job: PublishingJob, receipt: PublishReceipt, variant: ContentVariant | null, now: Date): Promise<void> {
  // The reconciliation guard: (provider, external_id) is unique. A retry after an ambiguous
  // timeout that DID land finds the existing row instead of creating a second post record.
  const [publication, created] = await ExternalPublication.findOrCreate({
    where: { provider: job.provider, external_id: receipt.externalId },
    defaults: {
      publishing_job_id: job.id,
      tenant_id: job.tenant_id,
      brand_id: job.brand_id,
      content_item_id: job.content_item_id,
      provider: job.provider,
      external_id: receipt.externalId,
      permalink: receipt.permalink,
      published_at: receipt.mode === 'handoff' ? null : new Date(receipt.publishedAt),
      current_status: receipt.mode === 'handoff' ? 'handoff_pending' : 'live',
      metadata: { mode: receipt.mode, ...receipt.requestMetadata },
    } as any,
  });
  await recordEvent(job, 'response', created ? 'publish_recorded' : 'publish_reconciled_existing', {
    httpStatus: receipt.httpStatus, providerCode: receipt.providerCode,
    payload: { external_id: receipt.externalId, mode: receipt.mode, publication_id: publication.id },
  }, now);

  // The short link goes live with the post. The composer mints links as `draft`, and until
  // this line nothing ever moved them: `/r/:shortCode` serves only `active`, so every link a
  // post carried answered 410 Gone. Found on 2026-09-11 while exercising the live release.
  // Activation is the freeze point (`published_at`): from here the UTM set a click joins on
  // cannot change. A handoff package counts - the operator pastes that text within minutes.
  // `where: status = 'draft'` keeps a retry or reconciliation from touching the timestamp.
  if (variant?.tracked_link_id) {
    await TrackedLink.update(
      { status: 'active', published_at: now },
      { where: { id: variant.tracked_link_id, status: 'draft' } },
    );
  }

  await job.update({ state: 'published' as PublishingJobState, claimed_by: null });
}

/** The switch as a verdict: an injected reader that throws counts as stopped (fail closed). */
async function haltNow(deps: WorkerDeps): Promise<boolean> {
  try {
    return await deps.killSwitch();
  } catch (err) {
    log('warn', 'kill_switch_read_failed', { treated_as: 'stopped', error_class: (err as Error)?.name ?? 'Error' });
    return true;
  }
}

/** Hold every due, unheld job so it does not publish by itself when the switch turns off (X5). */
async function holdDueJobs(now: Date, deps: WorkerDeps): Promise<number> {
  let held = 0;
  const dueNow = await PublishingJob.findAll({ where: dueUnheldWhere(now), order: [['publish_at', 'ASC']], limit: deps.batchSize });
  for (const job of dueNow) {
    // Re-read: holding a sibling earlier in this loop may already have cancelled this one.
    const fresh = await PublishingJob.findByPk(job.id);
    if (!fresh || !RUNNABLE_STATES.includes(fresh.state as PublishingJobState)) continue;
    await holdPublishingJob(fresh, fresh.state as PublishingJobState, 'kill_switch', now);
    held += 1;
  }
  return held;
}

/** Due, and not already held for a person. */
function dueUnheldWhere(now: Date): Record<string | symbol, unknown> {
  return { [Op.and]: [dueJobsWhere(now), NOT_HELD_WHERE] };
}

export async function runDueJobs(overrides: Partial<WorkerDeps> = {}): Promise<WorkerRunResult> {
  const deps = defaultWorkerDeps(overrides);
  const result: WorkerRunResult = { halted: false, haltReason: null, claimed: 0, published: 0, failed: 0, retried: 0, deadLettered: 0, skipped: 0 };

  const now = deps.now();
  if (await haltNow(deps)) {
    result.halted = true;
    result.haltReason = 'kill_switch_active';
    result.skipped += await holdDueJobs(now, deps);
    log('warn', 'publishing_halted', { reason: result.haltReason, stage: 'before_claim', held: result.skipped });
    return result;
  }

  const due = await PublishingJob.findAll({ where: dueUnheldWhere(now), order: [['publish_at', 'ASC']], limit: deps.batchSize });

  for (const job of due) {
    const previous = job.state as PublishingJobState;
    const [claimedRows] = await PublishingJob.update(
      { state: 'claimed', claimed_by: deps.workerId, claimed_at: now },
      { where: { id: job.id, state: previous } },
    );
    if (claimedRows === 0) { result.skipped += 1; continue; } // another worker got it
    result.claimed += 1;
    job.set({ state: 'claimed', claimed_by: deps.workerId, claimed_at: now });

    // Second check, right before the external action. A pause must mean now.
    if (await haltNow(deps)) {
      // Held for a person (X5), attempts untouched, and so is the rest of what is due.
      await holdPublishingJob(job, previous, 'kill_switch', now);
      result.claimed -= 1;
      result.skipped += 1 + await holdDueJobs(now, deps);
      result.halted = true;
      result.haltReason = 'kill_switch_active';
      log('warn', 'publishing_halted', { reason: result.haltReason, stage: 'before_publish', held_job: job.id }, job.id);
      break;
    }

    if (!isProviderKey(job.provider)) {
      await permanentFailure(job, `Unknown provider "${job.provider}".`, 'UnknownProvider', now);
      result.failed += 1;
      await reconcileItemStatus(job.content_item_id, job.scheduled_occurrence, now);
      continue;
    }

    let adapter: SocialProviderAdapter;
    try {
      adapter = deps.adapterFor(job.provider);
    } catch (err) {
      const e = err as ProviderPublishError;
      await permanentFailure(job, e.message, e.providerCode ?? e.name, now);
      result.failed += 1;
      await reconcileItemStatus(job.content_item_id, job.scheduled_occurrence, now);
      continue;
    }

    const outcome = await publishOne(job, adapter, deps);
    result[outcome] += 1;
    log(outcome === 'published' ? 'info' : 'warn', `job_${outcome}`, { provider: job.provider, item: job.content_item_id, attempts: job.attempts }, job.id);
    await reconcileItemStatus(job.content_item_id, job.scheduled_occurrence, deps.now());
  }

  return result;
}
