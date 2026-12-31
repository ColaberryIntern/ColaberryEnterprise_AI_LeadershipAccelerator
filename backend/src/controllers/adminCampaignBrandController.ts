import { Request, Response, NextFunction } from 'express';
import {
  InvalidBrandError,
  resolveCampaignBrand,
  type ResolvedCampaignBrand,
} from '../services/campaignBrandAssignment';
import { previewBrandChangeImpact, type BrandChangeImpact } from '../services/campaignBrandChangeGuard';
import {
  BrandChangePreviewBodySchema,
  CampaignBrandPatchSchema,
  CampaignIdParamsSchema,
} from '../schemas/campaignBrandSchema';

/**
 * Brand handling for campaign updates, and the read-only brand-change preview.
 *
 * Split from adminCampaignController (past the size ceiling) so the brand rules - validate,
 * resolve, and refuse a change that would silently cancel queued mail - live in one place.
 */

export const BRAND_REQUIRED_MESSAGE =
  'brand_id is required: choose the brand this campaign sends as (or pick a sender profile that belongs to a brand).';

/** Outcome of applying the brand part of a PATCH. `ok: false` carries the HTTP answer. */
export type BrandPatchOutcome =
  | { ok: true; patch: Record<string, unknown>; impact: BrandChangeImpact | null }
  | { ok: false; status: 400 | 404 | 409; body: Record<string, unknown> };

function logBrandEvent(event: string, outcome: 'success' | 'failure' | 'partial', context: Record<string, unknown>): void {
  console.info(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: outcome === 'success' ? 'info' : 'warn',
      service: 'backend',
      event,
      outcome,
      ...(outcome === 'success' ? {} : { error_class: 'ValidationError' }),
      context,
    }),
  );
}

/**
 * Validate, resolve and guard the brand fields of a campaign update.
 *
 * When the update would change the campaign's brand, the queued sends that the brand gate
 * would cancel under the NEW brand are counted (read-only). More than zero is a 409 unless
 * the body carries `confirm_brand_change: true`. `confirm_brand_change` is stripped from the
 * returned patch so it is never written. A body with no brand fields passes through.
 */
export async function applyBrandPatch(
  campaignId: string,
  body: Record<string, unknown>,
): Promise<BrandPatchOutcome> {
  const patch: Record<string, unknown> = { ...body };
  const confirm = patch.confirm_brand_change === true;
  delete patch.confirm_brand_change;

  if (!('brand_id' in patch) && !('sender_profile_id' in patch)) {
    return { ok: true, patch, impact: null };
  }

  // An empty string from a form select means "no brand", not "a brand called ''".
  if (patch.brand_id === '') patch.brand_id = null;
  if (patch.sender_profile_id === '') patch.sender_profile_id = null;

  const parsed = CampaignBrandPatchSchema.safeParse({
    brand_id: patch.brand_id,
    sender_profile_id: patch.sender_profile_id,
    confirm_brand_change: body.confirm_brand_change,
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      body: { error: 'Invalid brand fields', error_class: 'ValidationError', issues: parsed.error.issues },
    };
  }

  let brand: ResolvedCampaignBrand;
  try {
    brand = await resolveCampaignBrand({
      brandId: parsed.data.brand_id,
      senderProfileId: parsed.data.sender_profile_id,
    });
  } catch (err) {
    if (err instanceof InvalidBrandError) {
      return { ok: false, status: 400, body: { error: err.message, error_class: err.error_class } };
    }
    throw err;
  }

  patch.brand_id = brand.brand_id;
  // Only overwrite the tenant when a brand actually resolved; clearing it because someone
  // unset the brand would orphan the campaign from its tenant.
  if (brand.tenant_id) patch.tenant_id = brand.tenant_id;

  const impact = await previewBrandChangeImpact(campaignId, {
    brand_id: brand.brand_id,
    tenant_id: brand.tenant_id,
  });
  if (!impact) return { ok: false, status: 404, body: { error: 'Campaign not found' } };

  if (!impact.unchanged && impact.blocked_sends > 0 && !confirm) {
    logBrandEvent('campaign_brand_change_refused', 'partial', {
      campaign_id: campaignId,
      from_brand_id: impact.current_brand_id,
      to_brand_id: impact.new_brand_id,
      blocked_sends: impact.blocked_sends,
    });
    return {
      ok: false,
      status: 409,
      body: {
        error:
          `Changing the brand would cancel ${impact.blocked_sends} queued email(s) whose leads have no ` +
          'consent for the new brand. Resend with confirm_brand_change=true to proceed.',
        error_class: 'BrandChangeWouldCancelSends',
        blocked_sends: impact.blocked_sends,
        queued_sends: impact.queued_sends,
        blocked_by_reason: impact.blocked_by_reason,
      },
    };
  }

  if (!impact.unchanged) {
    logBrandEvent('campaign_brand_changed', 'success', {
      campaign_id: campaignId,
      from_brand_id: impact.current_brand_id,
      to_brand_id: impact.new_brand_id,
      blocked_sends: impact.blocked_sends,
      confirmed: confirm,
    });
  }
  return { ok: true, patch, impact };
}

/**
 * `POST /api/admin/campaigns/:id/brand-change-preview` - READ-ONLY.
 *
 * Tells the settings form "this change would cancel N queued emails" before it saves.
 * Writes nothing, cancels nothing and emits no ai_events.
 */
export async function handleBrandChangePreview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const params = CampaignIdParamsSchema.safeParse(req.params);
    const body = BrandChangePreviewBodySchema.safeParse(req.body ?? {});
    if (!params.success || !body.success) {
      res.status(400).json({
        error: 'Invalid request',
        error_class: 'ValidationError',
        issues: [...(params.success ? [] : params.error.issues), ...(body.success ? [] : body.error.issues)],
      });
      return;
    }

    let brand: ResolvedCampaignBrand;
    try {
      brand = await resolveCampaignBrand({ brandId: body.data.brand_id });
    } catch (err) {
      if (err instanceof InvalidBrandError) {
        res.status(400).json({ error: err.message, error_class: err.error_class });
        return;
      }
      throw err;
    }

    const impact = await previewBrandChangeImpact(params.data.id, {
      brand_id: brand.brand_id,
      tenant_id: brand.tenant_id,
    });
    if (!impact) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json({ impact });
  } catch (error) {
    next(error);
  }
}
