import { ContentItem, ContentVariant } from '../../models';
import { resolveAccountFor } from '../marketing/channelAccountResolver';
import { decidePublishMode, getProviderCapabilities, type ProviderKey } from '../publishing/providerCapabilities';
import { withEditRecorded } from './composerEdits';
import { assertWritable, WorkflowError, type Actor } from './contentWorkflowService';
import { isAccountUnreviewed } from './reviewedAccountRule';

/**
 * reviewedAccounts: ties an approval to the accounts it was given for.
 *
 * `saveAccountsForReview` stores each variant's account when the post is sent for review.
 * `reviewedAccountByVariant` checks them at approval and again before any job is created.
 * Without this, the account was first chosen at scheduling, so a post approved for one
 * account could be queued for another.
 *
 * FAILURE BEHAVIOR. A mismatch is a 409 that writes nothing, and there is no retry: a person
 * must review the post again. If sending for review fails after the accounts are saved, the
 * post has not moved to review and sending again is safe. If the account changes after a job
 * exists, the job keeps the reviewed account, whose credentials are destroyed, so it cannot
 * publish from the new one. Disconnecting an account fully and reconnecting it creates a new
 * account row, so the post needs a new review. Refreshing an expired connection does not.
 */

interface CurrentAccount {
  variant: ContentVariant;
  displayName: string;
  direct: boolean;
  currentId: string | null;
}

async function currentAccounts(item: ContentItem): Promise<CurrentAccount[]> {
  const variants = await ContentVariant.findAll({ where: { content_item_id: item.id }, order: [['provider', 'ASC']] });
  const out: CurrentAccount[] = [];
  for (const variant of variants) {
    const caps = getProviderCapabilities(variant.provider as ProviderKey);
    const account = await resolveAccountFor(item.tenant_id, item.brand_id, variant.provider);
    out.push({
      variant,
      displayName: caps.displayName,
      direct: decidePublishMode(caps, 'publish').mode === 'direct',
      currentId: account?.id ?? null,
    });
  }
  return out;
}

/**
 * Save the accounts the reviewer will be approving. If any changed, it is recorded as an edit:
 * the revision goes up, so an open request for the old account is stale and a job key made
 * for the old account is not reused. Returns the item to carry on with.
 */
export async function saveAccountsForReview(item: ContentItem, actor: Actor): Promise<ContentItem> {
  const changed = (await currentAccounts(item)).filter((a) => (a.variant.channel_account_id ?? null) !== a.currentId);
  if (changed.length === 0) return item;
  assertWritable(item);
  const edit = await withEditRecorded(item.id, actor, [], async () => {
    for (const a of changed) await a.variant.update({ channel_account_id: a.currentId });
  });
  return edit.item;
}

/**
 * The account each variant may publish from, by variant id, or a 409 naming the networks
 * whose account was not reviewed. Never returns an account that was not reviewed.
 */
export async function reviewedAccountByVariant(item: ContentItem): Promise<Map<string, string | null>> {
  const accounts = await currentAccounts(item);
  const unreviewed = accounts.filter((a) => isAccountUnreviewed(a.variant.channel_account_id ?? null, a.currentId, a.direct));
  if (unreviewed.length > 0) {
    throw new WorkflowError(
      `The connected account was not the one reviewed for: ${unreviewed.map((a) => a.displayName).join(', ')}. `
      + 'Save the post as a draft, then send it for approval again.',
      409,
      'AccountNotReviewed',
    );
  }
  return new Map(accounts.map((a): [string, string | null] => [
    a.variant.id,
    a.currentId && a.variant.channel_account_id === a.currentId ? a.currentId : null,
  ]));
}
