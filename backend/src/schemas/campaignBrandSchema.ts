import { z } from 'zod';

/**
 * Request contracts for the brand dimension of the admin campaign API.
 *
 * WHY A SEPARATE FILE. The campaign list, update and brand-change preview routes all read a
 * brand from the request, and the same three spellings ("a UUID", "none", "absent") have to
 * mean the same thing on every one of them. One schema per spelling keeps them from drifting.
 */

/** The literal the list filter accepts for "campaigns with no brand at all". */
export const UNBRANDED_FILTER = 'none' as const;

/**
 * `GET /api/admin/campaigns` query.
 *
 * `brand` is optional: absent means "every brand", `none` means "only unbranded rows", and a
 * UUID means "only that brand". Anything else is a 400 rather than a filter that silently
 * matches nothing, which would read as "this brand has no campaigns".
 */
export const CampaignListQuerySchema = z.object({
  type: z.string().trim().min(1).max(64).optional(),
  status: z.string().trim().min(1).max(32).optional(),
  brand: z.union([z.literal(UNBRANDED_FILTER), z.string().uuid()]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
// Not .strict(): the admin client sends cache-busting and UI params this route has always ignored.

export type CampaignListQuery = z.infer<typeof CampaignListQuerySchema>;

/** The `:id` route param on every per-campaign brand route. */
export const CampaignIdParamsSchema = z.object({ id: z.string().uuid() });

/**
 * The brand-related part of `PATCH /api/admin/campaigns/:id`.
 *
 * Only the fields this layer owns are checked; the rest of the PATCH body still goes through
 * the existing allowlist in campaignService. `brand_id: null` is allowed and means "unset".
 * `confirm_brand_change` is the operator's explicit acknowledgement that queued sends will be
 * cancelled by the brand gate; it is never written to the row.
 */
export const CampaignBrandPatchSchema = z.object({
  brand_id: z.string().uuid().nullable().optional(),
  sender_profile_id: z.string().uuid().nullable().optional(),
  confirm_brand_change: z.boolean().optional(),
});

/** `POST /api/admin/campaigns/:id/brand-change-preview` body. */
export const BrandChangePreviewBodySchema = z
  .object({ brand_id: z.string().uuid().nullable() })
  .strict();
