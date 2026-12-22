import { ContentItem, ContentItemMedia, MediaAsset, PublishingJob } from '../../models';
import type { ContentItemStatus } from '../../models/ContentItem';
import { snapshotItem } from '../content/composerEdits';
import { isReadOnlyImport } from '../content/contentWorkflow';
import { recordEdit, WorkflowError, type Actor } from '../content/contentWorkflowService';
import type { PublishingJobState } from '../publishing/publishingQueueQuery';

/**
 * attachedAssetGuard: an asset's posted text (alt text) is part of every post it is attached to. The publisher sends it
 * with the file (publishingWorker buildPayload), and LinkedIn shows a document's alt text as the post's document title.
 * So changing it on an asset attached to a post that holds an approval would publish words nobody approved.
 *
 * The library edits an ASSET, not a post, and one asset can sit on many posts, so recording an edit per post from here
 * would invalidate approvals as a side effect of a library edit. The deterministic rule is to refuse: detach the file
 * or send the post back first. Found by the BE7.4 follow-up 5 grade (Release 4), after pair 7's media finding.
 */

/**
 * What an alt-text change may do to a post carrying the file, for EVERY status (a new status does not compile until it
 * is given a rule). Pre-deploy audits kept finding one more status the earlier lists missed (pair 10 cycle 2: a
 * `partially_published` post with a dead-lettered job, revived by a manual retry, posted the new words), so the rule is
 * now a total table rather than a list of exceptions:
 * - record: nothing is approved yet; the change is allowed and recorded, so a reviewer who read the old words must look again.
 * - refuse: an approval exists or a publish is unfinished (any job, even a failed one, can be retried by hand).
 * - free: finished; nothing can be sent again without going back through draft (TRANSITIONS: published, removed and
 *   archived never publish again; cancelled and expired return to draft).
 */
type AltTextRule = 'record' | 'refuse' | 'free';
const ALT_TEXT_RULE: Readonly<Record<ContentItemStatus, AltTextRule>> = {
  idea: 'record', draft: 'record', ready_for_review: 'record', changes_requested: 'record', validation_failed: 'record',
  approved: 'refuse', scheduled: 'refuse', publishing: 'refuse', publish_failed: 'refuse', partially_published: 'refuse',
  published: 'free', cancelled: 'free', expired: 'free', removed_by_provider: 'free', archived: 'free',
};
const statusesWhere = (rule: AltTextRule): ContentItemStatus[] =>
  (Object.keys(ALT_TEXT_RULE) as ContentItemStatus[]).filter((s) => ALT_TEXT_RULE[s] === rule);

/** Job states that will still send this file: the publisher reads alt text fresh on every attempt (a retry included). */
const LIVE_JOB_STATES: readonly PublishingJobState[] = ['pending', 'retrying', 'claimed', 'publishing'];

/**
 * The ids of posts that carry this asset and are in a `refuse` status, or still have a live job (a belt over the
 * status rule: the publisher reads alt text fresh on every attempt, and an alt-text edit does not change the revision).
 */
export async function approvedPostsCarrying(assetId: string): Promise<string[]> {
  const links = await ContentItemMedia.findAll({ where: { media_asset_id: assetId } });
  if (links.length === 0) return [];
  const ids = links.map((l) => l.content_item_id);
  const approved = await ContentItem.findAll({ where: { id: ids, status: statusesWhere('refuse') } });
  const live = await PublishingJob.findAll({ where: { content_item_id: ids, state: [...LIVE_JOB_STATES] } });
  return [...new Set([...approved.map((i) => i.id), ...live.map((j) => j.content_item_id)])];
}

/** Refuse an alt-text change on an asset that is on an approved, scheduled, failed-to-publish or still-publishing post. */
export async function assertAltTextEditable(assetId: string): Promise<void> {
  const held = await approvedPostsCarrying(assetId);
  if (held.length > 0) {
    throw new WorkflowError(
      `This file is on ${held.length === 1 ? 'a post' : `${held.length} posts`} that ${held.length === 1 ? 'is' : 'are'} approved, scheduled or still publishing, and its description posts with it. `
      + 'Detach it from the post, or send the post back for approval, before changing the description.',
      409,
      'AssetOnApprovedPost',
    );
  }
}

/**
 * Record an alt-text change as an edit on every not-yet-approved post that carries the asset, so its revision moves.
 * Without this, an approver who read the old description (the digest email and the queue card both show it) could
 * approve the post after the change and it would publish words they never saw: approval compares only the revision
 * (found by pre-deploy audit pair 8, Release 4). Posts holding an approval never get here: assertAltTextEditable
 * refuses first. Imported history is read-only and never publishes, so it is skipped. Returns the posts recorded.
 * The library PATCH calls it BEFORE writing the asset, so a failure on either side is safe to retry. Not handled: an
 * approval of the bumped revision landing in the milliseconds before the asset write (as residual (c)).
 */
export async function recordAltTextEdit(assetId: string, actor: Actor): Promise<string[]> {
  const links = await ContentItemMedia.findAll({ where: { media_asset_id: assetId } });
  if (links.length === 0) return [];
  const posts = await ContentItem.findAll({ where: { id: links.map((l) => l.content_item_id), status: statusesWhere('record') } });
  const recorded: string[] = [];
  for (const post of posts) {
    if (isReadOnlyImport(post.metadata)) continue;
    const snapshot = await snapshotItem(post.id);
    await recordEdit(post.id, snapshot, snapshot, actor);
    recorded.push(post.id);
  }
  return recorded;
}

/**
 * An upload that reuses an asset with NO description fills it in (findOrCreateLibraryAsset). That is the same change
 * as a library alt-text edit, so it follows the same two rules: skipped while a post holding an approval carries the
 * file, and otherwise recorded on every unapproved carrying post BEFORE the write (found by pre-deploy audit pair 9,
 * cycle 1: the fill had only the first rule). Returns whether it filled.
 */
export async function fillMissingAltText(asset: MediaAsset, altText: string, actor: Actor): Promise<boolean> {
  if ((await approvedPostsCarrying(asset.id)).length > 0) return false;
  await recordAltTextEdit(asset.id, actor);
  await asset.update({ alt_text: altText });
  return true;
}
