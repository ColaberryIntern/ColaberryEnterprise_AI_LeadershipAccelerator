/**
 * The 30-minute rule everywhere (BE4.5, BCE-22, Ali's decision 2026-12-11 "block it everywhere").
 *
 * A post that belongs to a brand slot cannot be approved, scheduled or posted now through ANY path once that slot is
 * missed, or once the time is 30 minutes or less before the slot's time. The brand queue and the email links already
 * refuse this (approvalQueue.ts, actionTokens.ts); this guard puts the same refusal in the general composer, so the
 * composer screen cannot approve a missed post back into the queue.
 *
 * A post that is not tied to any brand slot is untouched: the guard finds no slot and returns.
 *
 * This module is a leaf on purpose. services/brandContent imports services/content (approveSlot calls decideApproval
 * and schedule), so the cutoff constant lives here and missedSlot.ts re-exports it, rather than content importing
 * brandContent and closing a cycle.
 *
 * FAILURE. A database error looking up the slot propagates to the caller (the action fails closed with a 500): it is
 * never swallowed into "no slot", because that would let a missed post through.
 */
import { BrandContentProducer, ContentPlanSlot } from '../../models';
import { WorkflowError } from './contentWorkflowService';

/**
 * The producer lists of every brand program whose slot holds this item (BE6.2). Usually zero or one list. Read through
 * the models, never services/brandContent, so this module stays a leaf.
 */
export type ProducerLookup = (itemId: string) => Promise<string[][]>;

export const defaultProducerLookup: ProducerLookup = async (itemId) => {
  const slots = (await ContentPlanSlot.findAll({ where: { content_item_id: itemId } })) as unknown as Array<{ brand_id: string }>;
  const lists: string[][] = [];
  for (const brandId of new Set(slots.map((s) => s.brand_id))) {
    const rows = (await BrandContentProducer.findAll({ where: { brand_id: brandId } })) as unknown as Array<{ admin_id: string }>;
    lists.push(rows.map((r) => String(r.admin_id)));
  }
  return lists;
};

/**
 * Producers never approve and never publish (BE6.2, BCE-40). Throws 403 ProducerCannotPublish when the acting admin is
 * a producer of the brand that owns this item's slot. An item on no brand slot, or an actor with no admin id (a
 * machine path), passes. A lookup failure propagates: the action fails closed.
 */
export async function assertNotBrandProducer(itemId: string, adminId: string | null | undefined, lookup: ProducerLookup = defaultProducerLookup): Promise<void> {
  if (!adminId) return;
  const lists = await lookup(itemId);
  if (lists.some((ids) => ids.includes(adminId))) {
    throw new WorkflowError('Producers deliver videos; they cannot approve, schedule or publish this brand\'s posts.', 403, 'ProducerCannotPublish');
  }
}

/** No approval by this long before the post's time: the slot is missed (BCE-22). */
export const BRAND_SLOT_APPROVAL_CUTOFF_MS = 30 * 60_000;

export interface GuardSlot { state: string; scheduled_for: Date | string }

export type SlotLookup = (itemId: string) => Promise<GuardSlot[]>;

export const defaultSlotLookup: SlotLookup = async (itemId) =>
  (await ContentPlanSlot.findAll({ where: { content_item_id: itemId } })) as unknown as GuardSlot[];

/**
 * Throws SlotMissed or ApprovalCutoff (both 409) when the item sits on a brand slot that is missed or inside its
 * cutoff, and AfterSlotTime (409) when publishAt is given and later than the slot's time (a slot's post cannot be
 * moved past its slot from the composer; reschedule the slot instead). Returns quietly for an item on no slot.
 */
export async function assertBrandSlotOpen(
  itemId: string,
  now: Date,
  opts: { publishAt?: Date; lookup?: SlotLookup } = {},
): Promise<void> {
  const slots = await (opts.lookup ?? defaultSlotLookup)(itemId);
  for (const slot of slots) {
    if (slot.state === 'missed') {
      throw new WorkflowError('This post\'s brand slot was missed: it was not approved 30 minutes before its time. Reschedule the slot to post it.', 409, 'SlotMissed');
    }
    const at = new Date(slot.scheduled_for).getTime();
    if (now.getTime() >= at - BRAND_SLOT_APPROVAL_CUTOFF_MS) {
      throw new WorkflowError('Approvals close 30 minutes before a brand slot\'s time. Reschedule the slot to post it.', 409, 'ApprovalCutoff');
    }
    if (opts.publishAt && opts.publishAt.getTime() > at) {
      throw new WorkflowError('A brand slot\'s post cannot be scheduled after its slot time. Reschedule the slot instead.', 409, 'AfterSlotTime');
    }
  }
}

/**
 * BE7.7 (Ali, 2026-12-15): "no late auto-retry of a failed post: retry near the planned time only, then tell Ali and
 * offer a new time." A brand slot's post may be retried automatically until this long after its slot's time, and not
 * after. Assumption (logged in the session log): 30 minutes, the same span as the approval cutoff on the other side
 * of the slot's time.
 */
export const BRAND_RETRY_WINDOW_MS = 30 * 60_000;

/**
 * The last moment an automatic retry of this item may run: its slot's time plus the retry window. Null for an item on
 * no brand slot, whose retries keep the worker's usual backoff. With more than one slot, the earliest wins (strictest).
 * A lookup failure propagates: the worker treats the job as failed this tick, never as "no deadline".
 */
export async function brandRetryDeadline(itemId: string, lookup: SlotLookup = defaultSlotLookup): Promise<Date | null> {
  const times = (await lookup(itemId)).map((s) => new Date(s.scheduled_for).getTime()).filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.min(...times) + BRAND_RETRY_WINDOW_MS) : null;
}
