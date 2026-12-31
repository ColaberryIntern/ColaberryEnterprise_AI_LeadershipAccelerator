// ─── Default brands for service-created campaigns ────────────────────────────
//
// Campaigns created by services (not by an operator picking a brand) still need a brand,
// because a NULL brand is invisible to the brand filters and ungoverned by the send-time
// brand gate. The rule (owner decision): B2B is colaberry-enterprise, B2C - admissions,
// Open House, students, alumni, Explorer - is colaberry-training.
//
// Resolved by SLUG, never by a hardcoded UUID: ids differ between local, preview and
// production databases, a slug does not.
//
// FAILURE MODE. A missing/inactive brand or a lookup error returns an unresolved brand
// (NULL) and logs a structured warning. It does not throw: these paths include boot-time
// seeds, and a brand table problem must not stop the backend starting. NULL is the
// pre-existing behaviour, surfaced downstream as Unattributed.

import { Brand } from '../models';
import { UNRESOLVED, type ResolvedCampaignBrand } from './campaignBrandAssignment';

export const CAMPAIGN_BRAND_SLUGS = {
  /** B2B: enterprise outreach, cold outbound to companies. */
  B2B: 'colaberry-enterprise',
  /** B2C: admissions, Open House, students, alumni, Explorer. */
  B2C: 'colaberry-training',
} as const;

export type CampaignBrandSlug = (typeof CAMPAIGN_BRAND_SLUGS)[keyof typeof CAMPAIGN_BRAND_SLUGS];

/** Look up an active brand by slug and return the brand + tenant pair to write on a campaign. */
export async function resolveBrandBySlug(slug: CampaignBrandSlug): Promise<ResolvedCampaignBrand> {
  try {
    const brand = (await Brand.findOne({
      attributes: ['id', 'tenant_id', 'status'],
      where: { slug },
      raw: true,
    })) as unknown as { id: string; tenant_id: string; status: string } | null;

    if (brand && brand.status === 'active') {
      return { brand_id: brand.id, tenant_id: brand.tenant_id, resolved_from: 'explicit' };
    }
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: 'backend',
        event: 'campaign_default_brand_missing',
        outcome: 'partial',
        error_class: 'ValidationError',
        context: { slug, found: !!brand, status: brand?.status ?? null },
      }),
    );
  } catch (err) {
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: 'backend',
        event: 'campaign_default_brand_lookup_failed',
        outcome: 'failure',
        error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
        context: { slug, message: err instanceof Error ? err.message : String(err) },
      }),
    );
  }
  return UNRESOLVED;
}
