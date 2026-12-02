import { Brand, Campaign, ContentApprovalRequest, ContentItem, ContentItemMedia, ContentVariant, MediaAsset } from '../../models';
import { pollFromMetadata } from './pollSpec';
import { listAccounts } from '../marketing/channelAccountService';
import { PROVIDER_KEYS, type ProviderKey } from '../publishing/providerCapabilities';
import { buildConfirmation, type ConfirmationInput, type ConfirmationSummary } from './composerConfirmation';
import { listItemLinks } from './composerLinkService';
import { WorkflowError } from './contentWorkflowService';

/**
 * Loads everything the confirmation surface shows and hands it to the pure builder.
 *
 * Validation state is read from what the last `validateItem` run persisted on the variant
 * rows, not re-run here: the confirmation describes the item AS VALIDATED, and if the
 * operator edited since, `validation.ran` is false and the readiness reasons say so. Re-running
 * silently on read would let a confirmation claim a green state the operator never saw.
 */

function isProviderKey(s: string): s is ProviderKey {
  return (PROVIDER_KEYS as readonly string[]).includes(s);
}

export async function buildItemConfirmation(itemId: string): Promise<ConfirmationSummary> {
  const item = await ContentItem.findByPk(itemId);
  if (!item) throw new WorkflowError('Content item not found', 404, 'NotFound');

  const [brand, campaign, variantRows, links, mediaRows, approval] = await Promise.all([
    item.brand_id ? Brand.findByPk(item.brand_id) : Promise.resolve(null),
    item.campaign_id ? Campaign.findByPk(item.campaign_id) : Promise.resolve(null),
    ContentVariant.findAll({ where: { content_item_id: itemId }, order: [['provider', 'ASC']] }),
    listItemLinks(itemId),
    ContentItemMedia.findAll({ where: { content_item_id: itemId }, order: [['position', 'ASC']] }),
    ContentApprovalRequest.findOne({ where: { content_item_id: itemId }, order: [['requested_at', 'DESC']] }),
  ]);

  // THIS SHEET'S ONE JOB IS TO SAY WHAT IS ABOUT TO HAPPEN, so it must not list an attachment
  // that publishingWorker will skip. A link asset has no bytes to upload (see the kind column on
  // media_assets), and the worker drops it with a warn rather than handing a provider a UUID.
  // Listing it unqualified would tell the operator an image is going out when it is not.
  //
  // Reported rather than hidden: the attachment really is on the item, and silently omitting it
  // would be its own lie - the operator would wonder where the thing they attached went.
  const assets = await Promise.all(mediaRows.map(async (m) => {
    const a = await MediaAsset.findByPk(m.media_asset_id);
    // ANNOTATED, not inferred. Without the annotation TypeScript widens this to `string` the
    // moment it becomes a mutable object-literal property with no contextual type, and the
    // literal union ConfirmationAsset.kind requires is lost - which is exactly what failed
    // Backend typecheck at 055e44fc.
    const kind: 'file' | 'link' = a?.kind === 'link' ? 'link' : 'file';
    return {
      id: m.media_asset_id,
      filename: a?.original_filename ?? null,
      mime_type: a?.mime_type ?? 'unknown',
      alt_text: a?.alt_text ?? null,
      position: m.position,
      kind,
      /** False for a link: it is attached, but no provider will receive it as media. */
      will_publish: kind === 'file',
    };
  }));

  const variants = variantRows.filter((r) => isProviderKey(r.provider)).map((r) => ({
    provider: r.provider as ProviderKey,
    body: r.body ?? '',
    is_manually_edited: Boolean(r.is_manually_edited),
    stale: Boolean(r.metadata?.stale),
    link_url: r.link_url ?? null,
    reviewed_account_id: r.channel_account_id ?? null,
  }));

  // Validation "ran" only if every variant carries a persisted verdict. A single 'pending'
  // means the last run predates a variant that exists now.
  const ran = variantRows.length > 0 && variantRows.every((r) => r.validation_state === 'valid' || r.validation_state === 'invalid');
  const blockers = ran
    ? variantRows.flatMap((r) => (Array.isArray(r.validation_errors) ? r.validation_errors : []).filter((p) => p?.severity === 'block'))
    : [];
  const validation: ConfirmationInput['validation'] = ran ? { ok: blockers.length === 0, blockers } : null;

  // The brand's connected accounts, newest first - the same order the scheduler resolves
  // them in (channelAccountResolver), so the account named here is the one that
  // would post, if it is the one that was reviewed.
  const connectedAccounts = item.brand_id
    ? (await listAccounts({ tenantIds: [item.tenant_id], brandId: item.brand_id }))
      .filter((a) => a.status === 'connected')
      .sort((a, b) => new Date(b.connected_at).getTime() - new Date(a.connected_at).getTime())
      .map((a) => ({ id: a.id, provider: a.provider, displayName: a.display_name, handle: a.handle, status: a.status }))
    : [];

  return buildConfirmation({
    item: {
      id: item.id,
      title: item.title,
      status: item.status,
      content_type: item.content_type,
      poll: pollFromMetadata(item.metadata),
      scheduled_for: item.scheduled_for ? new Date(item.scheduled_for).toISOString() : null,
      human_approved: Boolean(item.human_approved),
      revision: item.revision ?? 1,
    },
    brand: brand ? { id: brand.id, name: brand.name, timezone: brand.timezone ?? null } : null,
    campaign: campaign ? { id: campaign.id, name: campaign.name, utm_campaign_slug: campaign.utm_campaign_slug ?? null } : null,
    variants,
    links: links.map((l) => ({ provider: l.provider, short_url: l.shortUrl, final_url: l.finalUrl, utm: l.utm as unknown as Record<string, string> })),
    assets,
    approval: approval ? {
      status: approval.status,
      requested_by: approval.requested_by,
      requested_at: new Date(approval.requested_at).toISOString(),
      decided_by: approval.decided_by,
      decided_at: approval.decided_at ? new Date(approval.decided_at).toISOString() : null,
      decision_note: approval.decision_note,
    } : null,
    validation,
    connectedAccounts,
  });
}
