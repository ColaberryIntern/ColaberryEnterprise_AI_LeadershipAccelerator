import { ContentApprovalEvent, ContentApprovalRequest, ContentItem } from '../../models';
import type { ContentApprovalStatus } from '../../models/ContentApprovalRequest';
import type { ContentItemStatus } from '../../models/ContentItem';
import { transition } from './contentWorkflow';
import { WorkflowError, type Actor } from './contentWorkflowService';
import { reviewedAccountByVariant } from './reviewedAccounts';
import { assertBrandSlotOpen, assertNotBrandProducer } from './brandSlotGuard';
import { framingRefusal } from '../brandContent/businessFraming';
import { crossPostRefusal } from '../brandContent/crossPostRule';
import { linkPlacementRefusal } from '../brandContent/linkPlacement';
import { postedTexts } from '../brandContent/postedText';
import { talentRefusal } from '../brandContent/talentReview';

/**
 * contentApprovalService — the reviewer's half of the approval loop.
 *
 * `sendForApproval` (composerActionService) opens the request; this closes it. A decision
 * pins the revision it was made against (`revision_at_decision`), writes an append-only
 * event, and moves the item - and the three decisions land in three different places on
 * purpose: approved -> 'approved', changes requested -> 'changes_requested' (the author
 * edits and re-sends), rejected -> 'draft' (start over; the request is closed, not parked).
 *
 * A decision on a request whose revision no longer matches the item is refused. The
 * reviewer saw revision 3 and the item is now revision 4: approving would attach a verdict
 * to copy nobody reviewed. `recordEdit` normally withdraws the request before this can
 * happen; this is the backstop for the case where it did not.
 */

export type ApprovalDecision = 'approved' | 'changes_requested' | 'rejected';
export const APPROVAL_DECISIONS: readonly ApprovalDecision[] = ['approved', 'changes_requested', 'rejected'];

const ITEM_STATUS_FOR: Record<ApprovalDecision, ContentItemStatus> = {
  approved: 'approved',
  changes_requested: 'changes_requested',
  rejected: 'draft',
};

export async function decideApproval(
  itemId: string,
  decision: ApprovalDecision,
  actor: Actor,
  note: string | null = null,
  now: Date = new Date(),
): Promise<{ item: ContentItem; request: ContentApprovalRequest }> {
  const item = await ContentItem.findByPk(itemId);
  if (!item) throw new WorkflowError('Content item not found', 404, 'NotFound');
  // BCE-40 (BE6.2): a brand's producer never decides one of its posts, in any direction.
  await assertNotBrandProducer(itemId, actor.adminId);

  const request = await ContentApprovalRequest.findOne({ where: { content_item_id: itemId, status: 'pending' } });
  if (!request) throw new WorkflowError('No open approval request for this item.', 409, 'NoOpenRequest');

  const revision = item.revision ?? 1;
  const checkedStatus = item.status;
  if (request.revision_at_request !== revision) {
    throw new WorkflowError(
      `The open request is for revision ${request.revision_at_request}; the item is now revision ${revision}. Ask the author to re-send.`,
      409,
      'StaleRequest',
    );
  }

  const target = ITEM_STATUS_FOR[decision];
  const r = transition(item.status, target);
  if (!r.ok) throw new WorkflowError(r.reason, 409, 'IllegalTransition');

  // BCE-22: approving a brand slot's post is refused once the slot is missed or inside its 30-minute cutoff.
  // Asking for changes or rejecting stays open.
  if (decision === 'approved') await assertBrandSlotOpen(itemId, now);

  // BCE-14 (BE5.4): a brand video draft is approved only while its CURRENT body still carries the business problem,
  // who has it, the split and exactly one next step. Leaf import: businessFraming.ts imports nothing.
  if (decision === 'approved') {
    const refusal = framingRefusal(item.canonical_body, item.metadata);
    if (refusal) throw new WorkflowError(refusal, 409, 'FramingIncomplete');
    // BCE-43/44 (BE6.3): an engine draft never links to YouTube, and an avatar video carries its disclosure line.
    // Leaf import: crossPostRule.ts imports nothing.
    // BCE-25 (BE7.1): only an offer post carries a link, its own, at the end, unless Ali allowed it. Leaf import.
    // Both run on the post's text AND on what each network will post: an edited variant can differ.
    const engineDraft = Boolean((item.metadata as { draft?: unknown } | null)?.draft);
    const posted = engineDraft ? (await postedTexts(itemId)).map((p) => p.text) : [];
    for (const text of [item.canonical_body, ...posted]) {
      const crossPost = crossPostRefusal(text, item.metadata);
      if (crossPost) throw new WorkflowError(crossPost, 409, 'CrossPostRule');
      const placement = linkPlacementRefusal(text, item.metadata);
      if (placement) throw new WorkflowError(placement, 409, 'LinkPlacement');
    }
    // BE7.6 (Ali, 2026-12-18): an AI review holds an engine draft that offers Colaberry's people to employers, on the
    // post's text and every network's copy. A failure to review is a hold too (talentReview.ts). Runs last: it is the
    // only check here that calls out, and it is asked once per version of the text.
    if (engineDraft) {
      const talent = await talentRefusal(item, [item.canonical_body ?? '', ...posted], (metadata) => saveTalentReviews(itemId, metadata.talent_reviews));
      if (talent) throw new WorkflowError(talent, 409, 'TalentReview');
    }
  }

  // Approving vouches for the account too. Only approving: a reviewer can always ask for
  // changes or reject.
  if (decision === 'approved') await reviewedAccountByVariant(item);

  // The checks above can take tens of seconds (the AI review: a 20 s timeout and one retry), and a composer edit
  // during them only bumps the revision (recordEdit leaves a pending request open). Re-read both rows right before
  // the writes, so a decision never lands on text that changed after it was checked (pre-deploy audit, 2026-12-21).
  await assertUnchangedSinceChecked(itemId, request.id, revision, checkedStatus);

  const status: ContentApprovalStatus = decision;
  await request.update({
    status,
    decided_by: actor.adminId ?? null, // UUID column; the email goes on the event row below
    decided_at: now,
    decision_note: note,
    revision_at_decision: revision,
  });
  await ContentApprovalEvent.create({
    approval_request_id: request.id,
    content_item_id: itemId,
    event_type: decision,
    actor_admin_id: actor.adminId ?? null,
    actor_email: actor.email ?? null,
    note,
    payload: { revision },
    occurred_at: now,
  } as any);
  await item.update(decision === 'approved' ? { status: target, human_approved: true } : { status: target });
  return { item, request };
}

/**
 * Stores the talent review results and nothing else. The review runs for seconds, and the post's other settings (a poll,
 * a link choice) may be edited meanwhile; writing back the metadata read before the review would silently undo that
 * edit (pre-deploy audit, pair 5). So the results are merged into a fresh read. Not handled: an edit in the few
 * milliseconds between this read and its write (the same residual as the guard below).
 */
async function saveTalentReviews(itemId: string, reviews: unknown): Promise<void> {
  const latest = await ContentItem.findByPk(itemId);
  if (!latest) return;
  await latest.update({ metadata: { ...((latest.metadata ?? {}) as Record<string, unknown>), talent_reviews: reviews } });
}

/**
 * Refuses when the item was edited, moved, or its request decided or withdrawn while the decision was being checked.
 * Not handled: an edit in the few milliseconds between this read and the writes below it (no awaited call out sits
 * there, as before BE7.6); the brand queue and the composer approve button also hold the slot lock around this.
 */
async function assertUnchangedSinceChecked(itemId: string, requestId: string, revision: number, status: ContentItemStatus): Promise<void> {
  const [now, open] = await Promise.all([ContentItem.findByPk(itemId), ContentApprovalRequest.findByPk(requestId)]);
  if (!now || (now.revision ?? 1) !== revision || now.status !== status) {
    throw new WorkflowError(
      `The post changed while it was being checked (it is now revision ${now?.revision ?? 'gone'}). Re-send it for approval and decide again.`,
      409,
      'StaleRequest',
    );
  }
  if (!open || open.status !== 'pending') {
    throw new WorkflowError('This request was decided or withdrawn while it was being checked.', 409, 'NoOpenRequest');
  }
}
