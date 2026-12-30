import { ContentItem, ContentPlanSlot } from '../../models';
import { schedule, sendForApproval, saveDraft } from '../content/composerActionService';
import { decideApproval } from '../content/contentApprovalService';
import { updateItemDraft } from '../content/composerEdits';
import { setItemText } from '../content/composerService';
import { WorkflowError, type Actor } from '../content/contentWorkflowService';
import { centralDateKey } from '../centralDate';
import { listItemMedia, type ItemMediaView } from '../media/mediaAssetService';
import { addDays, isoWeekday } from './zonedTime';
import { pastCutoff } from './missedSlot';
import { findLinks, linkPlacementRefusal, type LinkOverride } from './linkPlacement';
import { postedTextRefusal } from './postedText';
import { withSlotLock } from './queueLock';
import { reviewIsStale, reviewRefusalOf, sendToSharedQueue } from './reviewSend';

/**
 * The approval queue (BE2.1, BCE-19, BCE-22): the brand's week of slots and the four things the
 * approver does to a slot's post. ONE service, exposed twice: admin routes for the web page and
 * board routes for SYNAPSE (routes/admin/brandContentQueueRoutes.ts, routes/board/boardBrandEngineRoutes.ts).
 *
 * Every write goes through the existing content workflow, never around it:
 *   approve     -> (send for approval if the post is a draft) -> decideApproval -> schedule at the slot time
 *   edit        -> setItemText (recordEdit: an approved or scheduled post goes back to draft, jobs cancelled); sets every
 *                  network's copy too, so the text saved is the text that posts
 *   reschedule  -> updateItemDraft({ scheduled_for }) and the slot's time; an approved or queued post is
 *                  unscheduled first (jobs cancelled, back to draft), so it is approved again at the new time
 *   skip        -> unschedule through updateItemDraft (or withdraw a pending review), then free the slot
 *
 * ONE APPROVAL PROCESS (Ali, 2026-12-29). The drafter sends each new post into the shared approval queue right away
 * (reviewSend.ts), and edit and reschedule send it back there, so the Brands page Approvals tab lists every post that
 * waits. Approving from that list ends in approveLoaded too (sharedApproval.ts), so both doors decide and schedule alike.
 *
 * WHAT IS SHOWN IS WHAT POSTS (BE7.1). The page shows the post's text; the publisher sends each network's own copy.
 * Approving is refused (409 TextMismatch) when they differ, and nothing is written: the approver saves the text he wants.
 *
 * LINKS (BE7.1, BCE-25). A post whose link breaks the placement rule is refused (409 LinkPlacement) before anything is
 * written. Approving it with allowLink records who allowed which links, and the rest of the workflow then accepts them.
 *
 * STALE REVISION. approve, edit and reschedule carry the revision the approver was looking at; a
 * different current revision is a 409 StaleRevision and nothing is written.
 *
 * IDEMPOTENT. Approving a post already scheduled at the slot time is a no-op (`already: true`);
 * a run that approved but failed to schedule (no connected account, say) completes on retry.
 * Skipping a skipped slot is a no-op.
 *
 * FAILURE. Workflow refusals surface as WorkflowError (status + errorClass) for the routes to map.
 * The steps are not one transaction (the composer services each write on their own); every
 * step is safe to re-run, which is the recovery path. Each action holds the slot's advisory lock
 * (queueLock.ts) for its whole length, so two actions on one slot run one after the other.
 */

export type SlotState = 'open' | 'planned' | 'drafted' | 'needs_media' | 'ready_for_review' | 'approved' | 'scheduled' | 'published' | 'skipped' | 'missed';

/** One attachment for the preview (BE2.2). url is a short-lived signed link, or null when nothing is renderable. */
export interface QueueMedia { url: string | null; mime_type: string; alt_text: string | null; position: number }
export interface QueueItem {
  id: string; status: string; revision: number; title: string | null; body: string | null; scheduled_for: string | null;
  /** Present on the week read only; action answers leave it out (the page keeps what it showed). */
  media?: QueueMedia[];
  /** Why the last send into the shared approval queue was refused (reviewSend.ts); null when it went through. */
  review_refusal?: { error_class: string; message: string } | null;
}
export type MediaLister = (contentItemId: string) => Promise<Pick<ItemMediaView, 'url' | 'mimeType' | 'altText' | 'position'>[]>;
export interface QueueSlot {
  id: string; local_date: string; slot_key: string; scheduled_for: string; pillar: string; format: string;
  state: SlotState; item: QueueItem | null;
}
export interface QueueWeek { brand_id: string; week_start: string; today: string; today_slots: QueueSlot[]; week: QueueSlot[] }

const SLOT_STATE_FOR_ITEM: Record<string, SlotState> = {
  draft: 'drafted', changes_requested: 'drafted', validation_failed: 'drafted',
  ready_for_review: 'ready_for_review', approved: 'approved', scheduled: 'scheduled',
  publishing: 'scheduled', published: 'published', partially_published: 'published',
};
export const slotStateFor = (itemStatus: string): SlotState => SLOT_STATE_FOR_ITEM[itemStatus] ?? 'drafted';

/** The Monday (Central) of the week holding `now`. */
export function weekStartFor(now: Date): string {
  const today = centralDateKey(now.getTime());
  return addDays(today, -isoWeekday(today)); // isoWeekday: 0 = Monday
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- model rows read by field
const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);

function view(slot: Row, item: Row | null): QueueSlot {
  return {
    id: slot.id, local_date: String(slot.local_date).slice(0, 10), slot_key: slot.slot_key,
    scheduled_for: iso(slot.scheduled_for) as string, pillar: slot.pillar, format: slot.format, state: slot.state,
    item: item ? {
      id: item.id, status: item.status, revision: item.revision ?? 1, title: item.title ?? null,
      body: item.canonical_body ?? null, scheduled_for: iso(item.scheduled_for), review_refusal: reviewRefusalOf(item.metadata),
    } : null,
  };
}

export async function readWeek(brandId: string, now: Date, weekStart: string = weekStartFor(now), mediaOf: MediaLister = listItemMedia): Promise<QueueWeek> {
  const dates = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const slots = (await ContentPlanSlot.findAll({ where: { brand_id: brandId, local_date: dates }, order: [['scheduled_for', 'ASC']] })) as unknown as Row[];
  const week: QueueSlot[] = [];
  for (const s of slots) {
    const v = view(s, s.content_item_id ? ((await ContentItem.findByPk(s.content_item_id)) as unknown as Row | null) : null);
    // A media read failure fails the whole read (500): approving a post whose pictures could not
    // be shown is worse than reloading.
    if (v.item) v.item.media = (await mediaOf(v.item.id)).map((m) => ({ url: m.url, mime_type: m.mimeType, alt_text: m.altText, position: m.position }));
    week.push(v);
  }
  const today = centralDateKey(now.getTime());
  return { brand_id: brandId, week_start: weekStart, today, today_slots: week.filter((s) => s.local_date === today), week };
}

async function loadSlot(brandId: string, slotId: string): Promise<{ slot: Row; item: Row | null }> {
  const slot = (await ContentPlanSlot.findByPk(slotId)) as unknown as Row | null;
  if (!slot || slot.brand_id !== brandId) throw new WorkflowError('No such slot on this brand.', 404, 'NotFound');
  const item = slot.content_item_id ? ((await ContentItem.findByPk(slot.content_item_id)) as unknown as Row | null) : null;
  return { slot, item };
}

function requireItem(item: Row | null): Row {
  if (!item) throw new WorkflowError('This slot has no post yet.', 409, 'NoPost');
  return item;
}

function assertRevision(item: Row, seen: number): void {
  const current = item.revision ?? 1;
  if (current !== seen) {
    throw new WorkflowError(`You approved revision ${seen}; the post is now revision ${current}. Reload and look again.`, 409, 'StaleRevision');
  }
}

export async function syncSlot(slot: Row, itemId: string): Promise<QueueSlot> {
  const item = (await ContentItem.findByPk(itemId)) as unknown as Row;
  const state = slotStateFor(item.status);
  if (slot.state !== state) await slot.update({ state });
  return view(slot, item);
}

export interface ApproveResult { slot: QueueSlot; already: boolean }
export interface ApproveOptions { allowLink?: boolean }

/** Refuses a misplaced link, or records that the approver allowed exactly the links he is looking at. */
async function settleLinks(item: Row, actor: Actor, now: Date, allowLink: boolean): Promise<void> {
  const body: string = item.canonical_body ?? '';
  if (allowLink && findLinks(body).length > 0) {
    const override: LinkOverride = { links: findLinks(body), by: actor.adminId ?? null, email: actor.email ?? null, at: now.toISOString(), revision: item.revision ?? 1 };
    await item.update({ metadata: { ...(item.metadata ?? {}), link_override: override } });
    return;
  }
  const refusal = linkPlacementRefusal(body, item.metadata);
  if (refusal) throw new WorkflowError(refusal, 409, 'LinkPlacement');
}

/** Every queue action runs under the slot's lock (queueLock.ts), so a double click or two saves at one revision cannot both pass. */
export function approveSlot(brandId: string, slotId: string, seenRevision: number, actor: Actor, now: Date, opts: ApproveOptions = {}): Promise<ApproveResult> {
  return withSlotLock(slotId, () => approveLocked(brandId, slotId, seenRevision, actor, now, opts));
}
export function editSlot(brandId: string, slotId: string, seenRevision: number, body: string, actor: Actor): Promise<{ slot: QueueSlot; invalidated: boolean; composer_url: string }> {
  return withSlotLock(slotId, () => editLocked(brandId, slotId, seenRevision, body, actor));
}
export function rescheduleSlot(brandId: string, slotId: string, seenRevision: number, to: Date, actor: Actor, now: Date): Promise<QueueSlot> {
  return withSlotLock(slotId, () => rescheduleLocked(brandId, slotId, seenRevision, to, actor, now));
}
export function skipSlot(brandId: string, slotId: string, actor: Actor): Promise<{ slot: QueueSlot; already: boolean }> {
  return withSlotLock(slotId, () => skipLocked(brandId, slotId, actor));
}

async function approveLocked(brandId: string, slotId: string, seenRevision: number, actor: Actor, now: Date, opts: ApproveOptions): Promise<ApproveResult> {
  const { slot, item: found } = await loadSlot(brandId, slotId);
  return approveLoaded(slot, requireItem(found), seenRevision, actor, now, opts);
}

/**
 * strict: false (the default; the brand queue, SYNAPSE, the email links, and the shared route when the reviewer names the
 * revision they saw): a draft is sent for approval first and a request left stale by an edit is re-sent, which is safe
 * because assertRevision already proved the approver is looking at the current revision.
 * strict: true (the shared route with no revision named): the post must already be in review at its current revision,
 * so decideApproval's own refusals (NoOpenRequest, StaleRequest) stand; nothing newer is sent on the reviewer's behalf.
 */
export interface ApproveLoadedOptions extends ApproveOptions { strict?: boolean; note?: string | null }

/**
 * The ONE approve: both the brand queue and the shared approval route end here, under the slot's lock (the caller
 * holds it), so approving in either place refuses the same cases with the same messages and ends the same way:
 * decided, then scheduled at the slot's time.
 */
export async function approveLoaded(slot: Row, item: Row, seenRevision: number, actor: Actor, now: Date, opts: ApproveLoadedOptions = {}): Promise<ApproveResult> {
  const strict = opts.strict === true;
  const when = new Date(slot.scheduled_for);
  if (item.status === 'scheduled' && iso(item.scheduled_for) === when.toISOString()) {
    return { slot: await syncSlot(slot, item.id), already: true };
  }
  // BCE-22 (BE4.3): a missed slot, or one inside its 30-minute cutoff, cannot be approved back into the queue.
  if (slot.state === 'missed') throw new WorkflowError('This slot was missed: it was not approved 30 minutes before its time. Reschedule it to post it.', 409, 'SlotMissed');
  assertRevision(item, seenRevision);
  if (when.getTime() <= now.getTime()) throw new WorkflowError('This slot\'s time has passed. Reschedule it first.', 409, 'SlotPassed');
  if (pastCutoff(when, now)) throw new WorkflowError('Approvals close 30 minutes before the post. Reschedule it to post it.', 409, 'ApprovalCutoff');

  const mismatch = await postedTextRefusal(item.id, item.canonical_body);
  if (mismatch) throw new WorkflowError(mismatch, 409, 'TextMismatch');
  await settleLinks(item, actor, now, opts.allowLink === true);

  // A refusal at the approval door (talent review, framing, link) leaves the post in review. An edit after it makes the
  // open request stale ("the open request is for revision 2"), so it is withdrawn and the edited text sent again.
  if (!strict) {
    if (item.status === 'ready_for_review' && (await reviewIsStale(item.id, item.revision ?? 1))) await saveDraft(item.id);
    const before = (await ContentItem.findByPk(item.id)) as unknown as Row;
    if (before.status === 'draft' || before.status === 'changes_requested') await sendForApproval(item.id, actor);
  }
  const current = (await ContentItem.findByPk(item.id)) as unknown as Row;
  // Strict: anything not yet approved goes to decideApproval, whose refusal (no open request, stale request) is the answer.
  if (current.status === 'ready_for_review' || (strict && current.status !== 'approved')) {
    await decideApproval(item.id, 'approved', actor, opts.note ?? 'Approved from the brand engine queue', now);
  }
  await schedule(item.id, when, now);
  return { slot: await syncSlot(slot, item.id), already: false };
}

async function editLocked(brandId: string, slotId: string, seenRevision: number, body: string, actor: Actor): Promise<{ slot: QueueSlot; invalidated: boolean; composer_url: string }> {
  const { slot, item: found } = await loadSlot(brandId, slotId);
  const item = requireItem(found);
  assertRevision(item, seenRevision);
  const { invalidation } = await setItemText(item.id, body, actor);
  // One approval process: the edited text goes back into the shared queue as a fresh request at the new revision
  // (an approval the edit broke is already invalidated by recordEdit; a pending request is now stale and is replaced).
  await sendToSharedQueue(item.id, actor);
  return { slot: await syncSlot(slot, item.id), invalidated: invalidation.invalidated, composer_url: `/admin/marketing/composer/${item.id}` };
}

async function rescheduleLocked(brandId: string, slotId: string, seenRevision: number, to: Date, actor: Actor, now: Date): Promise<QueueSlot> {
  if (Number.isNaN(to.getTime()) || to.getTime() <= now.getTime()) throw new WorkflowError('The new time must be in the future.', 400, 'ValidationError');
  const { slot, item } = await loadSlot(brandId, slotId);
  // Every refusal runs BEFORE the first write, so a refused move leaves the post, its job and the
  // slot exactly as they were (a 409 must never half-change an approved post).
  if (item) assertRevision(item, seenRevision);
  const localDate = centralDateKey(to.getTime());
  if (localDate !== String(slot.local_date).slice(0, 10)) {
    const taken = await ContentPlanSlot.findOne({ where: { brand_id: brandId, local_date: localDate, slot_key: slot.slot_key } });
    if (taken) throw new WorkflowError(`The ${slot.slot_key} slot on ${localDate} is already taken. Nothing was changed.`, 409, 'SlotTaken');
  }
  if (item) {
    if (item.status === 'ready_for_review') await saveDraft(item.id); // withdraw the review of the old time
    // A queued post's jobs carry the OLD time. Unscheduling first is a schedule change recordEdit
    // always invalidates (losing a schedule), so its jobs are cancelled and it returns to draft
    // even when the move is inside the 15-minute tolerance. Approve then queues it at the new time.
    if (item.status === 'scheduled' || item.status === 'approved') await updateItemDraft(item.id, { scheduled_for: null }, actor);
    await updateItemDraft(item.id, { scheduled_for: to.toISOString() }, actor);
  }
  // A missed slot with no post reopens when moved; one with a post takes its state from the post (syncSlot).
  await slot.update({ scheduled_for: to, local_date: localDate, ...(slot.state === 'missed' && !item ? { state: 'open', reason: null } : {}) });
  if (!item) return view(slot, null);
  await sendToSharedQueue(item.id, actor, now); // back into the shared queue for the new time (reviewSend.ts)
  return syncSlot(slot, item.id);
}

async function skipLocked(brandId: string, slotId: string, actor: Actor): Promise<{ slot: QueueSlot; already: boolean }> {
  const { slot, item } = await loadSlot(brandId, slotId);
  if (slot.state === 'skipped') return { slot: view(slot, null), already: true };
  if (item) {
    if (item.status === 'published' || item.status === 'publishing') {
      throw new WorkflowError('This post is already going out; it cannot be skipped.', 409, 'AlreadyPublishing');
    }
    if (item.status === 'ready_for_review') await saveDraft(item.id);
    else if (item.scheduled_for) await updateItemDraft(item.id, { scheduled_for: null }, actor);
  }
  await slot.update({ state: 'skipped', content_item_id: null, reason: `Skipped by ${actor.email ?? 'the approver'}` });
  return { slot: view(slot, null), already: false };
}
