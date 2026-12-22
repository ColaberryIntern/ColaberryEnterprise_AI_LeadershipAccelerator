import { ContentVariant } from '../../models';
import { deriveVariantText } from '../content/composerVariants';
import { getProviderCapabilities, PROVIDER_KEYS, type ProviderKey } from '../publishing/providerCapabilities';
import { assemblePostText } from '../publishing/postText';

/**
 * What each network will post, against what the approver is shown (BE7.1, BCE-19).
 *
 * The approval queue shows one text: the post's canonical body. The publisher sends the network's own variant, plus a
 * link attached to it (publishingWorker.buildPayload, postText.ts). Those can differ: a variant edited in the composer,
 * a body changed there without regenerating, a link minted there. Approving must never send words the approver did not see.
 *
 * Read only. A failed read throws, so the approval fails rather than passing unchecked. NOT COVERED: the paid-placement
 * disclosure, which the publisher adds on purpose and which is not the approver's copy.
 */

export interface PostedText { provider: ProviderKey; text: string }

const isProviderKey = (p: string): p is ProviderKey => (PROVIDER_KEYS as readonly string[]).includes(p);

/** The text each network will post for this item, with any attached link, without the disclosure. */
export async function postedTexts(itemId: string): Promise<PostedText[]> {
  const rows = await ContentVariant.findAll({ where: { content_item_id: itemId }, order: [['provider', 'ASC']] });
  return rows.flatMap((r) => (isProviderKey(r.provider)
    ? [{ provider: r.provider, text: assemblePostText({ text: r.body ?? '', linkUrl: r.link_url ?? null, disclosureText: null }) }]
    : []));
}

/** Why the shown text is not what would post, or null when every network posts it. */
export async function postedTextRefusal(itemId: string, shown: string | null | undefined): Promise<string | null> {
  const different = (await postedTexts(itemId))
    .filter((p) => p.text.trim() !== deriveVariantText(shown ?? '', getProviderCapabilities(p.provider)).trim())
    .map((p) => getProviderCapabilities(p.provider).displayName);
  if (different.length === 0) return null;
  return `The copy saved for ${different.join(' and ')} is not the text shown here. Choose Edit, then Save, to post the text shown.`;
}
