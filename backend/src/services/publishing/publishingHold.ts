import { Op, type Transaction } from 'sequelize';
import { ContentItem, PlatformDeliveryEvent, PublishingJob } from '../../models';
import { canTransition } from '../content/contentWorkflow';
import { KILL_SWITCH_HOLD_KEY } from '../socialPostingGuard';
import type { PublishingJobState } from './publishingQueueQuery';

/**
 * What a publishing job held by the kill switch turns into (stop-guard plan X5, publishing row).
 *
 * Before this, a halted worker left due jobs `pending` (or released its claim back to them),
 * so the first tick after the switch went off published everything that had been stopped
 * (the old auto-resume, publishingEndToEnd.test.ts). Rule 4 says nothing held is released
 * automatically, so a held job now waits for a person, in one of two ways:
 *
 * 1. ITEM BACK TO `approved` (preferred; an existing status via an existing transition).
 *    When the item is `scheduled`, `contentWorkflow.TRANSITIONS.scheduled` allows `approved`
 *    (the pre-schedule state a reviewer's decision leaves it in). Every runnable job of that
 *    item is set to `cancelled` (an existing job state, not a failure) and the item goes back to
 *    `approved`, still `human_approved`. Release = a person presses Schedule or Publish now
 *    (composerActionService.schedule/publishNow), which mints fresh jobs for a new occurrence.
 *
 * 2. MARKER (fallback, when no legal transition exists: the item is `publishing`,
 *    `partially_published` or `publish_failed`, typically a sibling already went out or a
 *    retry is pending). The job keeps its state and gets `policy_snapshot.kill_switch_hold =
 *    true` (policy_snapshot is an existing JSONB column, NOT NULL, default {}). The worker's
 *    due-jobs read excludes marked rows (NOT_HELD_WHERE). Release = a person's Retry on that
 *    job (publishingReceiptService.retryJob), which clears the marker.
 *
 * Neither path touches `attempts`, `last_error`, or the dead-letter fields: a hold is not a
 * failure. An internal `kill_switch_hold` delivery event records each hold for the audit trail.
 */

/** Rows NOT carrying the hold marker. policy_snapshot is NOT NULL, so NOT(@>) is never NULL. */
export const NOT_HELD_WHERE: Record<symbol, unknown> = { [Op.not]: { policy_snapshot: { [Op.contains]: { [KILL_SWITCH_HOLD_KEY]: true } } } };

const HOLDABLE_JOB_STATES: readonly PublishingJobState[] = ['pending', 'retrying', 'claimed'];

export type PublishingHoldMode = 'item_returned_to_approved' | 'marked';

export function isJobHeld(job: { policy_snapshot?: Record<string, any> | null }): boolean {
  return job.policy_snapshot?.[KILL_SWITCH_HOLD_KEY] === true;
}

type Tx = { transaction?: Transaction };

/**
 * Run `work` in one transaction when the models are bound to a Sequelize instance (production),
 * so cancelling the jobs and moving the item back to `approved` land together or not at all.
 * The in-memory test fake has no `sequelize`, so there it runs directly.
 */
async function inTransaction<T>(work: (opts: Tx) => Promise<T>): Promise<T> {
  const seq = (PublishingJob as unknown as { sequelize?: { transaction?: (fn: (t: unknown) => Promise<T>) => Promise<T> } }).sequelize;
  return seq?.transaction ? seq.transaction((t) => work({ transaction: t as Transaction })) : work({});
}

async function holdEvent(job: PublishingJob, mode: PublishingHoldMode, cause: string, now: Date, opts: Tx = {}): Promise<void> {
  await PlatformDeliveryEvent.create({
    publishing_job_id: job.id, provider: job.provider, direction: 'internal', event_type: 'kill_switch_hold',
    http_status: null, provider_code: null,
    message: `Held by the kill switch (${cause}); waiting for a person (${mode === 'marked' ? 'Retry' : 'Schedule or Publish now'}).`,
    payload_redacted: { mode, cause }, correlation_id: job.id, occurred_at: now,
  }, opts);
}

/**
 * Hold one job. `previous` is the state it had before this worker claimed it (equal to its
 * current state when it was never claimed).
 */
export async function holdPublishingJob(job: PublishingJob, previous: PublishingJobState, cause: string, now: Date): Promise<PublishingHoldMode> {
  const item = await ContentItem.findByPk(job.content_item_id);
  if (item && item.status === 'scheduled' && canTransition('scheduled', 'approved')) {
    return inTransaction(async (opts) => {
      const siblings = await PublishingJob.findAll({
        where: { content_item_id: job.content_item_id, state: { [Op.in]: HOLDABLE_JOB_STATES as PublishingJobState[] } },
        ...(opts as object),
      });
      const all = siblings.some((s) => s.id === job.id) ? siblings : [job, ...siblings];
      for (const s of all) {
        await s.update({
          state: 'cancelled' as PublishingJobState, claimed_by: null, claimed_at: null, next_retry_at: null,
          policy_snapshot: { ...(s.policy_snapshot || {}), kill_switch_hold_record: { cause, at: now.toISOString(), mode: 'item_returned_to_approved' } },
        }, opts as object);
        await holdEvent(s, 'item_returned_to_approved', cause, now, opts);
      }
      await item.update({ status: 'approved' }, opts as object);
      return 'item_returned_to_approved' as const;
    });
  }
  await job.update({
    state: previous, claimed_by: null, claimed_at: null,
    policy_snapshot: { ...(job.policy_snapshot || {}), [KILL_SWITCH_HOLD_KEY]: true, kill_switch_hold_cause: cause, kill_switch_held_at: now.toISOString() },
  });
  await holdEvent(job, 'marked', cause, now);
  return 'marked';
}

/** The marker with the hold fields removed (used by a person's Retry). */
export function clearedHoldSnapshot(snapshot: Record<string, any> | null | undefined): Record<string, any> {
  const { [KILL_SWITCH_HOLD_KEY]: _h, kill_switch_hold_cause: _c, kill_switch_held_at: _a, ...rest } = snapshot || {};
  return rest;
}
