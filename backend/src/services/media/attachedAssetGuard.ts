import { ContentItem, ContentItemMedia, PublishingJob } from '../../models';
import { STATUSES_HOLDING_AN_APPROVAL } from '../content/contentWorkflow';
import { WorkflowError } from '../content/contentWorkflowService';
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

/** Job states that will still send this file: the publisher reads alt text fresh on every attempt (a retry included). */
const LIVE_JOB_STATES: readonly PublishingJobState[] = ['pending', 'retrying', 'claimed', 'publishing'];

/**
 * The ids of posts that carry this asset and either hold an approval or still have a job that will post it. The second
 * half covers a post that is mid-publish (`publishing`, `partially_published`) with a retry waiting: an alt-text edit
 * does not change the revision, so the stale-revision guard would not stop that retry (found by the follow-up 5 grade).
 */
export async function approvedPostsCarrying(assetId: string): Promise<string[]> {
  const links = await ContentItemMedia.findAll({ where: { media_asset_id: assetId } });
  if (links.length === 0) return [];
  const ids = links.map((l) => l.content_item_id);
  const approved = await ContentItem.findAll({ where: { id: ids, status: [...STATUSES_HOLDING_AN_APPROVAL] } });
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
