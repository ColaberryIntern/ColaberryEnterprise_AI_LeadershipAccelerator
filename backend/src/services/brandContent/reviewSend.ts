import { ContentApprovalRequest, ContentItem, ContentPlanSlot } from '../../models';
import { saveDraft, sendForApproval } from '../content/composerActionService';
import { WorkflowError, type Actor } from '../content/contentWorkflowService';

/**
 * ONE approval process (Ali, 2026-12-29: "there should be one approval process - not two - they should be connected").
 *
 * A brand-engine post goes into the SHARED approval queue (content_items + content_approval_requests, the Brands page
 * Approvals tab) as soon as it exists, instead of waiting as a draft until Ali taps Approve on the brand engine page.
 * The send is the composer's own sendForApproval: the same validation gate, the same reviewed accounts, the same
 * one-open-request invariant. Nothing here goes around it.
 *
 * Called by the drafter (a new draft), by the queue's edit and reschedule (the post is back to draft, or its open
 * request is for an older revision), and by the one-off backfill script.
 *
 * REFUSALS. A workflow refusal (validation, an illegal move) leaves the post a draft, exactly as the queue left it
 * before, and is written to the post as metadata.review_send so the brand engine page can say why. The brand engine's
 * Approve still works on it: approveSlot sends a draft itself and shows the same refusal. A later successful send
 * clears the note.
 *
 * FAILURE. A non-workflow error (the database) propagates: each caller decides whether its own work may go on (the
 * drafter logs and continues with the brand's other slots; the backfill counts it as failed). Every step is safe to
 * re-run: a post already in review at its current revision is a no-op.
 */

/** The drafter runs as no person; the request's requested_by is null, as backlogPass does for its job actor. */
export const ENGINE_ACTOR: Actor = { adminId: null, email: null };

export interface ReviewRefusal { error_class: string; message: string; at: string; revision: number }
export type ReviewSendResult =
  | { outcome: 'sent' }
  | { outcome: 'already' }
  | { outcome: 'not_a_draft'; status: string }
  | { outcome: 'refused'; refusal: ReviewRefusal };

/** True when the item's open approval request was made for an older revision. */
export async function reviewIsStale(itemId: string, revision: number): Promise<boolean> {
  const open = await ContentApprovalRequest.findOne({ where: { content_item_id: itemId, status: 'pending' } });
  return !!open && open.revision_at_request !== revision;
}

const SENDABLE = new Set(['draft', 'changes_requested']);

export async function sendToSharedQueue(itemId: string, actor: Actor = ENGINE_ACTOR, now: Date = new Date()): Promise<ReviewSendResult> {
  let item = await ContentItem.findByPk(itemId);
  if (!item) throw new WorkflowError('Content item not found', 404, 'NotFound');
  if (item.status === 'ready_for_review') {
    if (!(await reviewIsStale(itemId, item.revision ?? 1))) return { outcome: 'already' };
    // An edit left the open request on an older revision: withdraw it so the new text is what gets reviewed.
    await saveDraft(itemId);
    item = (await ContentItem.findByPk(itemId)) as ContentItem;
  }
  if (!SENDABLE.has(item.status)) return { outcome: 'not_a_draft', status: item.status };
  try {
    await sendForApproval(itemId, actor);
  } catch (err) {
    if (!(err instanceof WorkflowError)) throw err;
    const refusal: ReviewRefusal = { error_class: err.errorClass, message: err.message, at: now.toISOString(), revision: item.revision ?? 1 };
    await writeNote(itemId, refusal);
    await syncSlots(itemId, 'drafted');
    return { outcome: 'refused', refusal };
  }
  await writeNote(itemId, null);
  await syncSlots(itemId, 'ready_for_review');
  return { outcome: 'sent' };
}

/**
 * The brand engine page reads the slot's own state, so it follows the post here (approvalQueue's syncSlot does the same
 * after its actions). Only the two states this send moves between are touched: a slot that is approved, scheduled,
 * missed or skipped is never rewritten by a send.
 */
async function syncSlots(itemId: string, state: 'drafted' | 'ready_for_review'): Promise<void> {
  await ContentPlanSlot.update({ state }, { where: { content_item_id: itemId, state: ['drafted', 'ready_for_review'] } });
}

/** Stores (or clears) the last refusal on a fresh read, so a concurrent metadata change is not overwritten. */
async function writeNote(itemId: string, refusal: ReviewRefusal | null): Promise<void> {
  const latest = await ContentItem.findByPk(itemId);
  if (!latest) return;
  const metadata = { ...((latest.metadata ?? {}) as Record<string, unknown>) };
  if (!refusal && !('review_send' in metadata)) return;
  if (refusal) metadata.review_send = refusal; else delete metadata.review_send;
  await latest.update({ metadata });
}

/** The refusal stored on a post, for the brand engine page; null when the last send went through. */
export function reviewRefusalOf(metadata: unknown): Pick<ReviewRefusal, 'error_class' | 'message'> | null {
  const r = (metadata as { review_send?: Partial<ReviewRefusal> } | null)?.review_send;
  return r && typeof r.message === 'string' ? { error_class: String(r.error_class ?? 'WorkflowError'), message: r.message } : null;
}
