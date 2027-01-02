import api from '../utils/api';

/**
 * Campaign brand API client.
 *
 * One place for the three calls the campaign screens make about brands, so the list page,
 * the create modal and the settings brand card cannot read the response shapes differently.
 */

export interface CampaignBrand {
  id: string;
  slug: string;
  name: string;
  /** Picks the brand's tag colors. Optional: the assignable-brands list does not send it. */
  default_theme_key?: string | null;
}

/** The literal the list endpoint accepts for "campaigns with no brand". */
export const UNBRANDED_FILTER = 'none';

export interface BrandChangeImpact {
  campaign_id: string;
  current_brand_id: string | null;
  new_brand_id: string | null;
  unchanged: boolean;
  queued_sends: number;
  blocked_sends: number;
  blocked_by_reason: Record<'preference_denies' | 'no_consent' | 'no_relationship', number>;
}

/** Active brands a campaign can be assigned to (`/api/admin/campaigns/assignable-brands`). */
export async function fetchAssignableBrands(): Promise<CampaignBrand[]> {
  const res = await api.get('/api/admin/campaigns/assignable-brands');
  const rows: unknown = res.data?.brands;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((b): b is CampaignBrand => !!b && typeof b.id === 'string' && typeof b.name === 'string')
    .map((b) => ({ id: b.id, slug: String(b.slug ?? ''), name: b.name }));
}

/** Read-only: how many queued sends a move to `brandId` would cancel. Writes nothing. */
export async function previewBrandChange(campaignId: string, brandId: string | null): Promise<BrandChangeImpact> {
  const res = await api.post(`/api/admin/campaigns/${campaignId}/brand-change-preview`, { brand_id: brandId });
  return res.data.impact as BrandChangeImpact;
}

/**
 * Save a campaign's brand through the normal update route, so the server's brand
 * resolution validates it. `confirm` acknowledges that queued sends will be canceled.
 */
export async function saveCampaignBrand(campaignId: string, brandId: string | null, confirm: boolean): Promise<void> {
  await api.patch(`/api/admin/campaigns/${campaignId}`, {
    brand_id: brandId,
    ...(confirm ? { confirm_brand_change: true } : {}),
  });
}
