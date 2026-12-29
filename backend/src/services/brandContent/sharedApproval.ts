import { ContentApprovalRequest, ContentItem, ContentPlanSlot } from '../../models';
import { decideApproval, type ApprovalDecision } from '../content/contentApprovalService';
import { WorkflowError, type Actor } from '../content/contentWorkflowService';
import type { QueueSlot } from './approvalQueue';
import type { ProgramView } from './programStore';
import { NOT_APPROVER_MESSAGE } from './approverRule'; // a leaf: it imports only the auth identity check

/**
 * The shared approval route's decision (POST /api/admin/content/:id/approval, the composer confirm step reached from
 * the Brands page Approvals tab), connected to the brand engine (Ali, 2026-12-29: "one approval process - not two").
 *
 *   a post on no brand slot -> decideApproval, exactly as before (one slot lookup, nothing else from the brand engine)
 *   a brand-engine post     -> the brand's approver rule first (the SAME check as the brand queue route, passed in by the
 *                              route as `authorize`), then:
 *                                approved: approveLoaded (approvalQueue.ts), the brand queue's own approve: decided,
 *                                          then scheduled at the slot's time, with the queue's refusals and messages
 *                                          (missed, passed, 30-minute cutoff, text mismatch, link placement)
 *                                changes requested / rejected: decideApproval, then the slot takes the post's state
 *
 * The brand engine's modules are imported lazily, on the brand path only, so the composer route loads none of them for
 * an ordinary post. The caller holds the slot's lock (withItemSlotLock), the same key the queue takes, so the two doors act one at a time.
 *
 * FAILURE. A refusal is a WorkflowError (status + errorClass) for the route to answer; a database error propagates
 * (500). Approve is safe to retry: a post already scheduled at its slot time is a no-op, and one decided but not yet
 * scheduled (no connected account, say) completes on the retry.
 */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- model rows read by field

/** Whether this admin may decide this brand's posts. The route passes the brand queue's own access check. */
export type BrandAuthorizer = (program: ProgramView) => Promise<boolean>;

export interface SharedDecisionDeps {
  programFor(brandId: string): Promise<ProgramView | null>;
}
const defaultDeps: SharedDecisionDeps = {
  programFor: async (b) => (await import('./programStore')).sequelizeProgramStore.getByBrand(b),
};

export interface SharedDecisionResult { item: ContentItem; request: ContentApprovalRequest | null; slot: QueueSlot | null }

export async function decideSharedApproval(
  itemId: string,
  decision: ApprovalDecision,
  actor: Actor,
  note: string | null,
  authorize: BrandAuthorizer,
  opts: { seenRevision?: number | null; now?: Date } = {},
  deps: SharedDecisionDeps = defaultDeps,
): Promise<SharedDecisionResult> {
  const now = opts.now ?? new Date();
  const slot = (await ContentPlanSlot.findOne({ where: { content_item_id: itemId } })) as unknown as Row | null;
  if (!slot) {
    const { item, request } = await decideApproval(itemId, decision, actor, note, now);
    return { item, request, slot: null };
  }
  // A brand post is decided only by the brand's approver, on every decision, as on the brand queue. A brand with no
  // program has no approver to match, so it is refused rather than left open to anyone.
  const program = await deps.programFor(slot.brand_id);
  if (!program || !(await authorize(program))) throw new WorkflowError(NOT_APPROVER_MESSAGE, 403, 'NotApprover');

  const item = (await ContentItem.findByPk(itemId)) as unknown as Row | null;
  if (!item) throw new WorkflowError('Content item not found', 404, 'NotFound');
  // Loaded here, on the brand path only: a post on no slot never loads the brand engine's queue.
  const { approveLoaded, syncSlot } = await import('./approvalQueue');
  let view: QueueSlot;
  if (decision === 'approved') {
    // With the revision the reviewer saw, the queue's own approve (a stale request is re-sent: they are looking at the
    // current text, assertRevision proves it). Without one, strict: decideApproval's StaleRequest / NoOpenRequest stand.
    const seen = opts.seenRevision ?? null;
    view = (await approveLoaded(slot, item, seen ?? item.revision ?? 1, actor, now, { strict: seen === null, note: note ?? 'Approved from the shared approvals list' })).slot;
  } else {
    await decideApproval(itemId, decision, actor, note, now);
    view = await syncSlot(slot, itemId);
  }
  const fresh = (await ContentItem.findByPk(itemId)) as ContentItem;
  const request = await ContentApprovalRequest.findOne({ where: { content_item_id: itemId }, order: [['requested_at', 'DESC']] });
  return { item: fresh, request, slot: view };
}
