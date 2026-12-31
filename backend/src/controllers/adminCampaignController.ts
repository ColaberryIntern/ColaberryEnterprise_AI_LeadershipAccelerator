import { Request, Response, NextFunction } from 'express';
import { withGhlContactUrls } from '../services/leads/ghlLinkDecorator';
import {
  createCampaign,
  listCampaigns,
  getCampaignById,
  updateCampaign,
  deleteCampaign,
  activateCampaign,
  pauseCampaign,
  completeCampaign,
  enrollLeadsInCampaign,
  removeLeadFromCampaign,
  getMatchingLeads,
  getCampaignStats,
  getCampaignLeads,
  CampaignApprovalNotWritableError,
  type CampaignType,
  type CampaignStatus,
} from '../services/campaignService';
import {
  searchPeople,
  enrichPerson,
  importApolloResults,
  getApolloQuota,
} from '../services/apolloService';
import { generatePreview, generateICPProfile } from '../services/aiMessageService';
import { reverseEngineerCampaign, rebuildCampaignFromPrompt } from '../services/campaignRebuildService';
import { getCampaignAnalytics } from '../services/campaignAnalyticsService';
import {
  getCampaignSettings,
  updateCampaignSettings,
  updateCampaignGTM,
  getEnrichedCampaignLeads,
  getLeadCampaignTimeline,
  syncAllCampaignLeadsToGhl,
  getCampaignGhlStatus,
  resyncCampaignLead,
} from '../services/campaignService';
import { sendSmsViaGhl } from '../services/ghlService';
import { getTestOverrides } from '../services/settingsService';
import Lead from '../models/Lead';
import {
  InvalidBrandError,
  listAssignableBrands,
  resolveCampaignBrand,
} from '../services/campaignBrandAssignment';
import { CampaignFunnelStageSchema } from '../schemas/campaignPlanningSchema';
import { CampaignListQuerySchema } from '../schemas/campaignBrandSchema';
import { applyBrandPatch, BRAND_REQUIRED_MESSAGE } from './adminCampaignBrandController';
import { CAMPAIGN_TYPES, CAMPAIGN_FUNNEL_STAGES } from '../models/Campaign';

// ── Campaign CRUD ────────────────────────────────────────────────────

export async function handleListCampaigns(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Validated so a malformed brand filter is a 400, not a filter that silently matches
    // nothing and reads as "this brand has no campaigns".
    const parsed = CampaignListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid campaign list query', error_class: 'ValidationError', issues: parsed.error.issues });
      return;
    }
    const { type, status, brand, page, limit } = parsed.data;
    const result = await listCampaigns({
      // type/status stay plain strings as before; the service narrows them to its unions.
      type: type as CampaignType | undefined,
      status: status as CampaignStatus | undefined,
      brand,
      page,
      limit,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleCreateCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const {
      name,
      description,
      type,
      sequence_id,
      targeting_criteria,
      channel_config,
      budget_total,
      ai_system_prompt,
      brand_id,
      sender_profile_id,
    } = req.body;

    if (!name || !type) {
      res.status(400).json({ error: 'name and type are required' });
      return;
    }

    // Derived from the model rather than written out again. The literal list here admitted only
    // email lifecycle types, so a marketing campaign - the kind a post or landing page is
    // attributed to - could not be created through any API at all, and the composer's picker had
    // nothing to offer and no way to be filled.
    const validTypes: readonly string[] = CAMPAIGN_TYPES;
    if (!validTypes.includes(type)) {
      res.status(400).json({ error: 'Invalid campaign type' });
      return;
    }

    const adminId = req.admin?.sub;
    if (!adminId) {
      res.status(401).json({ error: 'Admin authentication required' });
      return;
    }

    // Resolved BEFORE the insert so a bad brand id is a 400 rather than a campaign
    // that exists with a dangling foreign key.
    let brand;
    try {
      brand = await resolveCampaignBrand({ brandId: brand_id, senderProfileId: sender_profile_id });
    } catch (err) {
      if (err instanceof InvalidBrandError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }

    // Brand is required. A campaign with no brand is invisible to the brand filters and is
    // never scoped by the send-time brand gate, so it is refused here rather than created
    // as Unattributed.
    if (!brand.brand_id) {
      res.status(400).json({ error: BRAND_REQUIRED_MESSAGE, error_class: 'ValidationError' });
      return;
    }

    const campaign = await createCampaign({
      name,
      description,
      type,
      sequence_id,
      targeting_criteria,
      channel_config,
      budget_total,
      ai_system_prompt,
      created_by: adminId,
      brand_id: brand.brand_id,
      tenant_id: brand.tenant_id,
      sender_profile_id: sender_profile_id ?? null,
    });

    res.status(201).json({ campaign, brand_resolved_from: brand.resolved_from });
  } catch (error) {
    next(error);
  }
}

export async function handleGetCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await getCampaignById(req.params.id as string);
    if (!result) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * Brands a campaign can be created under.
 *
 * Its own endpoint rather than a field on some existing payload, because the
 * campaign form needs the list BEFORE a campaign exists.
 */
export async function handleListAssignableBrands(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    res.json({ brands: await listAssignableBrands() });
  } catch (error) {
    next(error);
  }
}

export async function handleUpdateCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Re-resolved on update too, so correcting a campaign's brand is possible and
    // an invalid one is still refused rather than written.
    const patch: Record<string, any> = { ...req.body };

    // funnel_stage is an enum the ranking logic branches on, so an unrecognised value is
    // refused here rather than stored and discovered later by whatever tries to rank on it.
    // The allowed set comes from CAMPAIGN_FUNNEL_STAGES itself - see the note on that
    // constant for why it is the source of truth rather than a copy.
    if (patch.funnel_stage !== undefined && patch.funnel_stage !== null) {
      const parsed = CampaignFunnelStageSchema.safeParse(patch.funnel_stage);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid funnel_stage',
          error_class: 'ValidationError',
          allowed: CAMPAIGN_FUNNEL_STAGES,
        });
        return;
      }
      patch.funnel_stage = parsed.data;
    }

    // Brand fields are validated, resolved and guarded in one place: a change that would
    // make the brand gate cancel queued sends is a 409 unless confirm_brand_change=true.
    const brandOutcome = await applyBrandPatch(req.params.id as string, patch);
    if (!brandOutcome.ok) {
      res.status(brandOutcome.status).json(brandOutcome.body);
      return;
    }

    const campaign = await updateCampaign(req.params.id as string, brandOutcome.patch);
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json({ campaign });
  } catch (error) {
    // C0.13. An attempt to write the approval record is a bad request, not a server
    // fault: the caller asked for something the approval model forbids. Surfacing it as
    // a 400 that names the field is the whole fix - the previous behavior was a 200 that
    // had silently discarded it, so a caller could believe an approval was recorded.
    if (error instanceof CampaignApprovalNotWritableError) {
      res.status(400).json({ error: error.message, fields: error.fields });
      return;
    }
    next(error);
  }
}

export async function handleDeleteCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await deleteCampaign(req.params.id as string);
    if (!result.success) {
      const status = result.error === 'Campaign not found' ? 404 : 409;
      res.status(status).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
}

// ── Campaign Lifecycle ───────────────────────────────────────────────

export async function handleActivateCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const campaign = await activateCampaign(req.params.id as string);
    res.json({ campaign });
  } catch (error: any) {
    if (error.message.includes('not found') || error.message.includes('Cannot activate')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handlePauseCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const campaign = await pauseCampaign(req.params.id as string);
    res.json({ campaign });
  } catch (error: any) {
    if (error.message.includes('not found') || error.message.includes('not active')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleCompleteCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const campaign = await completeCampaign(req.params.id as string);
    res.json({ campaign });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

// ── Lead Enrollment ──────────────────────────────────────────────────

export async function handleEnrollLeads(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { lead_ids } = req.body;
    if (!Array.isArray(lead_ids) || lead_ids.length === 0) {
      res.status(400).json({ error: 'lead_ids must be a non-empty array' });
      return;
    }
    const results = await enrollLeadsInCampaign(req.params.id as string, lead_ids);
    res.json({ results });
  } catch (error: any) {
    if (error.message.includes('not found') || error.message.includes('no sequence')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleRemoveLeadFromCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const leadId = parseInt(req.params.leadId as string, 10);
    if (isNaN(leadId)) {
      res.status(400).json({ error: 'Invalid lead ID' });
      return;
    }
    const result = await removeLeadFromCampaign(req.params.id as string, leadId);
    res.json({ result });
  } catch (error: any) {
    if (error.message.includes('not enrolled')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGetMatchingLeads(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const leads = await getMatchingLeads(req.params.id as string);
    res.json({ leads, count: leads.length });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGetCampaignStats(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const stats = await getCampaignStats(req.params.id as string);
    res.json({ stats });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGetCampaignLeads(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, page, limit } = req.query;
    const result = await getCampaignLeads(req.params.id as string, {
      status: status as string,
      page: page ? parseInt(page as string, 10) : undefined,
      limit: limit ? parseInt(limit as string, 10) : undefined,
    });
    // One batched CRM-link resolution for the page; the UI must not build this URL itself.
    const leads = await withGhlContactUrls(result.leads, (row: any) => row?.lead);
    res.json({ ...result, leads });
  } catch (error) {
    next(error);
  }
}

// ── Apollo Integration ───────────────────────────────────────────────

export async function handleApolloSearch(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await searchPeople(req.body);
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not configured')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleApolloImport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { people } = req.body;
    if (!Array.isArray(people) || people.length === 0) {
      res.status(400).json({ error: 'people must be a non-empty array' });
      return;
    }
    const result = await importApolloResults(people);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleApolloEnrich(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400).json({ error: 'email is required' });
      return;
    }
    const person = await enrichPerson(email);
    res.json({ person });
  } catch (error: any) {
    if (error.message.includes('not configured')) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleApolloQuota(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const quota = await getApolloQuota();
    res.json(quota);
  } catch (error) {
    next(error);
  }
}

// ── Campaign Analytics ──────────────────────────────────────────────

export async function handleGetCampaignAnalytics(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const days = req.query.days ? parseInt(req.query.days as string, 10) : undefined;
    const analytics = await getCampaignAnalytics(req.params.id as string, days);
    res.json({ analytics });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

// ── Campaign Settings ───────────────────────────────────────────────

export async function handleGetCampaignSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const settings = await getCampaignSettings(req.params.id as string);
    res.json({ settings });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleUpdateCampaignSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const incoming = req.body.settings || req.body;
    // OH1w: the membership settings are a contract; a malformed one is refused, never stored.
    const { validateOnComplete } = await import('../services/campaignMembership');
    const problems = validateOnComplete(incoming?.on_complete, req.params.id as string);
    if (incoming?.takes_precedence !== undefined && typeof incoming.takes_precedence !== 'boolean') problems.push('takes_precedence must be true or false');
    if (problems.length) {
      res.status(400).json({ error: problems.join('; ') });
      return;
    }
    const settings = await updateCampaignSettings(req.params.id as string, incoming);
    res.json({ settings });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleUpdateCampaignGTM(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { goals, gtm_notes, description } = req.body;
    const campaign = await updateCampaignGTM(req.params.id as string, { goals, gtm_notes, description });
    res.json({ campaign });
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

// ── Enriched Lead Details + Timeline ────────────────────────────────

export async function handleGetEnrichedCampaignLeads(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await getEnrichedCampaignLeads(req.params.id as string);
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGetLeadCampaignTimeline(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await getLeadCampaignTimeline(req.params.id as string, parseInt(req.params.leadId as string, 10));
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

// ── AI Preview ───────────────────────────────────────────────────────

export async function handleAIPreview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { channel, ai_instructions, tone, system_prompt } = req.body;
    if (!channel || !ai_instructions) {
      res.status(400).json({ error: 'channel and ai_instructions are required' });
      return;
    }
    const result = await generatePreview(channel, ai_instructions, tone, system_prompt);
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not configured')) {
      res.status(400).json({ error: 'OpenAI API key not configured' });
      return;
    }
    next(error);
  }
}

// ── GHL CRM Integration ──────────────────────────────────────────────

export async function handleGhlSync(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const force = req.body?.force === true;
    const result = await syncAllCampaignLeadsToGhl(req.params.id as string, force);
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGhlResyncLead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { leadId } = req.body;
    if (!leadId) {
      res.status(400).json({ error: 'leadId is required' });
      return;
    }
    const result = await resyncCampaignLead(req.params.id as string, Number(leadId));
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGhlStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await getCampaignGhlStatus(req.params.id as string);
    res.json(result);
  } catch (error: any) {
    if (error.message.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
}

export async function handleGhlTestSms(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const testOverrides = await getTestOverrides();
    if (!testOverrides.enabled || !testOverrides.email) {
      res.status(400).json({ error: 'Test mode must be enabled with a test email to send test SMS' });
      return;
    }

    // Find lead by test email
    const lead = await Lead.findOne({ where: { email: testOverrides.email } });
    if (!lead?.ghl_contact_id) {
      res.status(400).json({ error: 'Test lead not found in GHL. Sync the test lead first.' });
      return;
    }

    const message = req.body.message || 'This is a test SMS from Colaberry Enterprise AI.';
    const result = await sendSmsViaGhl(lead.ghl_contact_id, message);

    if (result.success) {
      res.json({ message: 'Test SMS sent via GHL', contact_id: lead.ghl_contact_id });
    } else {
      res.status(500).json({ error: result.error || 'Failed to send test SMS' });
    }
  } catch (error) {
    next(error);
  }
}

// ── AI-Generated ICP Profile ────────────────────────────────────────

export async function handleGenerateICP(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = req.params.id as string;
    const campaign = await getCampaignById(id);
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }

    const profile = await generateICPProfile({
      name: campaign.name,
      description: campaign.description,
      type: campaign.type,
      goals: campaign.goals,
      gtm_notes: campaign.gtm_notes,
      ai_system_prompt: campaign.ai_system_prompt,
    });

    res.json({ profile });
  } catch (error) {
    next(error);
  }
}

// ── Reverse Engineer ───────────────────────────────────────────────

export async function handleReverseEngineer(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await reverseEngineerCampaign(req.params.id as string);
    res.json(result);
  } catch (error: any) {
    console.error('[ReverseEngineer] Error:', error.message);
    if (error.message?.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    if (error.message?.includes('not configured')) {
      res.status(400).json({ error: 'OpenAI API key not configured' });
      return;
    }
    if (error.message?.includes('timeout') || error.message?.includes('ETIMEDOUT') || error.code === 'ETIMEDOUT') {
      res.status(504).json({ error: 'AI generation timed out. Please try again.' });
      return;
    }
    res.status(500).json({ error: error.message || 'Reverse engineer failed' });
  }
}

// ── Rebuild Campaign ──────────────────────────────────────────────

export async function handleRebuildCampaign(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { ai_system_prompt } = req.body;
    if (!ai_system_prompt) {
      res.status(400).json({ error: 'ai_system_prompt is required' });
      return;
    }
    const result = await rebuildCampaignFromPrompt(req.params.id as string, ai_system_prompt);
    res.json(result);
  } catch (error: any) {
    console.error('[RebuildCampaign] Error:', error.message);
    if (error.message?.includes('not found')) {
      res.status(404).json({ error: error.message });
      return;
    }
    if (error.message?.includes('not configured')) {
      res.status(400).json({ error: 'OpenAI API key not configured' });
      return;
    }
    if (error.message?.includes('timeout') || error.message?.includes('ETIMEDOUT') || error.code === 'ETIMEDOUT') {
      res.status(504).json({ error: 'AI generation timed out. Please try again.' });
      return;
    }
    res.status(500).json({ error: error.message || 'Rebuild failed' });
  }
}
