import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { getRampStatus, manualAdvanceRamp } from '../../services/autonomousRampService';
import {
  freezeEvolution,
  unfreezeEvolution,
  approveVariant,
  rejectVariant,
} from '../../services/campaignEvolutionService';
import { CampaignVariant } from '../../models';
import {
  submitForApproval,
  approveCampaign,
  rejectCampaign,
  goLive,
  pauseCampaignApproval,
  completeCampaignApproval,
} from '../../services/campaignApprovalService';
import { generateTrackedLink, getCampaignROI } from '../../services/campaignLinkService';
import {
  handleListCampaigns,
  handleCreateCampaign,
  handleListAssignableBrands,
  handleGetCampaign,
  handleUpdateCampaign,
  handleDeleteCampaign,
  handleActivateCampaign,
  handlePauseCampaign,
  handleCompleteCampaign,
  handleEnrollLeads,
  handleRemoveLeadFromCampaign,
  handleGetMatchingLeads,
  handleGetCampaignStats,
  handleGetCampaignLeads,
  handleApolloSearch,
  handleApolloImport,
  handleApolloEnrich,
  handleApolloQuota,
  handleAIPreview,
  handleGetCampaignAnalytics,
  handleGetCampaignSettings,
  handleUpdateCampaignSettings,
  handleUpdateCampaignGTM,
  handleGetEnrichedCampaignLeads,
  handleGetLeadCampaignTimeline,
  handleGhlSync,
  handleGhlStatus,
  handleGhlTestSms,
  handleGhlResyncLead,
  handleGenerateICP,
  handleReverseEngineer,
  handleRebuildCampaign,
} from '../../controllers/adminCampaignController';
import { handleCuratedEnrollment } from '../../controllers/adminCuratedEnrollmentController';
import {
  handleCreateICPProfile,
  handleListICPProfiles,
  handleGetICPProfile,
  handleUpdateICPProfile,
  handleDeleteICPProfile,
  handleSearchApolloFromProfile,
  handleRefreshProfileStats,
  handleGetProfileRecommendations,
  handleApplyRecommendation,
  handleSearchAndEnroll,
  handleScorePreview,
  handleBuildColdCampaign,
  handleGetSequenceTemplates,
} from '../../controllers/icpProfileController';
import {
  handleListRecommendations,
  handleGetRecommendationStats,
  handleApproveRecommendation as handleApproveLeadRec,
  handleRejectRecommendation as handleRejectLeadRec,
  handleBulkApproveRecommendations,
} from '../../controllers/leadRecommendationController';

import { handleBrandChangePreview } from '../../controllers/adminCampaignBrandController';

const router = Router();

// Campaigns
router.get('/api/admin/campaigns', requireAdmin, handleListCampaigns);
router.post('/api/admin/campaigns', requireAdmin, handleCreateCampaign);
router.post('/api/admin/campaigns/build-cold', requireAdmin, handleBuildColdCampaign);
// Registered before '/api/admin/campaigns/:id' so the literal segment is not
// swallowed by the id param — the ordering trap this repo has hit before.
router.get('/api/admin/campaigns/assignable-brands', requireAdmin, handleListAssignableBrands);
router.get('/api/admin/campaigns/sequence-templates', requireAdmin, handleGetSequenceTemplates);
router.get('/api/admin/campaigns/:id', requireAdmin, handleGetCampaign);
router.patch('/api/admin/campaigns/:id', requireAdmin, handleUpdateCampaign);
// READ-ONLY: how many queued sends a brand change would cancel. The settings form calls it
// before saving so the operator sees the count; the PATCH enforces the same rule (409).
router.post('/api/admin/campaigns/:id/brand-change-preview', requireAdmin, handleBrandChangePreview);

// Assign (or confirm) the campaign's canonical UTM slug. The composer needs one before it
// can mint tracked links; until this endpoint existed nothing in the app wrote the column.
const SlugParams = z.object({ id: z.string().uuid() });
const SlugBody = z.object({
  offer: z.string().trim().max(80).nullable().optional(),
  audience: z.string().trim().max(80).nullable().optional(),
  // The brand the operator picked in the composer, used ONLY when the campaign has none.
  brand_id: z.string().uuid().nullable().optional(),
}).strict();
router.post('/api/admin/campaigns/:id/slug', requireAdmin, async (req: Request, res: Response) => {
  const params = SlugParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json({ error: 'Campaign id must be a UUID', error_class: 'ValidationError' });
  const body = SlugBody.safeParse(req.body ?? {});
  if (!body.success) return void res.status(400).json({ error: 'Validation failed', error_class: 'ValidationError', details: body.error.flatten() });
  try {
    const { assignCampaignSlug } = await import('../../services/marketing/campaignSlugService');
    const { WorkflowError } = await import('../../services/content/contentWorkflowService');
    try {
      const result = await assignCampaignSlug(params.data.id, {
        offer: body.data.offer,
        audience: body.data.audience,
        brandId: body.data.brand_id ?? null,
      });
      res.json({
        campaign_id: result.campaign.id,
        utm_campaign_slug: result.slug,
        unchanged: result.unchanged,
        // So the composer can refresh a campaign that just gained a brand.
        brand_id: result.campaign.brand_id,
      });
    } catch (err) {
      if (err instanceof WorkflowError) return void res.status(err.status).json({ error: err.message, error_class: err.errorClass });
      throw err;
    }
  } catch (err: any) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'marketing',
      event: 'campaign_slug_failed', outcome: 'failure',
      error_class: err?.name ?? 'Error', context: { campaignId: params.data.id, message: String(err?.message ?? err).slice(0, 200) },
    }));
    res.status(500).json({ error: 'Failed to assign the campaign slug', error_class: 'InternalError' });
  }
});
router.delete('/api/admin/campaigns/:id', requireAdmin, handleDeleteCampaign);
router.post('/api/admin/campaigns/:id/activate', requireAdmin, handleActivateCampaign);
router.post('/api/admin/campaigns/:id/pause', requireAdmin, handlePauseCampaign);
router.post('/api/admin/campaigns/:id/complete', requireAdmin, handleCompleteCampaign);
// C6.6. Declared BEFORE the ':id' routes so "curated-enrollment" is never read as a
// campaign id. It takes no id at all: the campaign is resolved by name and type inside the
// service, because scoping this path to the one executive outreach campaign is a
// requirement rather than a caller's choice.
router.post('/api/admin/campaigns/curated-enrollment', requireAdmin, handleCuratedEnrollment);
router.post('/api/admin/campaigns/:id/enroll-leads', requireAdmin, handleEnrollLeads);
router.delete('/api/admin/campaigns/:id/leads/:leadId', requireAdmin, handleRemoveLeadFromCampaign);
router.get('/api/admin/campaigns/:id/matching-leads', requireAdmin, handleGetMatchingLeads);
router.get('/api/admin/campaigns/:id/stats', requireAdmin, handleGetCampaignStats);
router.get('/api/admin/campaigns/:id/analytics', requireAdmin, handleGetCampaignAnalytics);
router.get('/api/admin/campaigns/:id/settings', requireAdmin, handleGetCampaignSettings);
router.patch('/api/admin/campaigns/:id/settings', requireAdmin, handleUpdateCampaignSettings);
router.patch('/api/admin/campaigns/:id/gtm', requireAdmin, handleUpdateCampaignGTM);
router.get('/api/admin/campaigns/:id/lead-details', requireAdmin, handleGetEnrichedCampaignLeads);
router.get('/api/admin/campaigns/:id/leads/:leadId/timeline', requireAdmin, handleGetLeadCampaignTimeline);
router.get('/api/admin/campaigns/:id/leads', requireAdmin, handleGetCampaignLeads);
router.post('/api/admin/campaigns/:id/ghl-sync', requireAdmin, handleGhlSync);
router.get('/api/admin/campaigns/:id/ghl-status', requireAdmin, handleGhlStatus);
router.post('/api/admin/campaigns/:id/ghl-test-sms', requireAdmin, handleGhlTestSms);
router.post('/api/admin/campaigns/:id/ghl-resync-lead', requireAdmin, handleGhlResyncLead);

/**
 * Campaign 360 Attribution (T019). Three models over the campaign's identified leads, with
 * identity coverage and the credit-sum guard reported rather than hidden.
 */
// Bounded window: 0 attributes nothing, years attribute a visit from another life. 1-365 days
// is the range in which the answer means something. Zod, per the contract rule - the hand-written
// regex and Number() checks this replaces were the T019 verifier's convention finding.
const AttributionParams = z.object({ id: z.string().uuid() });
const AttributionQuery = z.object({ window: z.coerce.number().int().min(1).max(365).default(30) });

router.get('/api/admin/campaigns/:id/attribution', requireAdmin, async (req: Request, res: Response) => {
  const params = AttributionParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: 'Campaign id must be a UUID', error_class: 'ValidationError', details: params.error.flatten() });
    return;
  }
  const query = AttributionQuery.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: 'window must be an integer number of days from 1 to 365', error_class: 'ValidationError', details: query.error.flatten() });
    return;
  }
  const id = params.data.id;
  const rawWindow = query.data.window;
  try {
    const { getCampaignAttribution } = await import('../../services/marketing/campaignAttributionService');
    res.json(await getCampaignAttribution(id, rawWindow));
  } catch (err: any) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'marketing',
      event: 'campaign_attribution_failed', outcome: 'failure',
      error_class: err?.name ?? 'Error', context: { campaignId: id, message: String(err?.message ?? err).slice(0, 200) },
    }));
    res.status(500).json({ error: 'Failed to compute attribution', error_class: 'InternalError' });
  }
});
router.post('/api/admin/campaigns/:id/generate-icp', requireAdmin, handleGenerateICP);
router.post('/api/admin/campaigns/:id/reverse-engineer', requireAdmin, handleReverseEngineer);
router.post('/api/admin/campaigns/:id/rebuild', requireAdmin, handleRebuildCampaign);

// Campaign Mode Override
router.patch('/api/admin/campaigns/:id/mode', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { mode } = req.body;
    // Validate: null (inherit) or valid mode
    if (mode !== null && mode !== undefined) {
      const { getProfile } = await import('../../intelligence/profiles/executionProfiles');
      const profile = getProfile(mode);
      if (!profile || profile.name !== mode) { res.status(400).json({ error: `Invalid mode: ${mode}` }); return; }
    }
    const { Campaign } = await import('../../models');
    const campaign = await Campaign.findByPk(req.params.id as string);
    if (!campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }
    // Typed write, no cast — see the note in autonomousRequirementExpansionService.
    campaign.mode_override = mode || null;
    await campaign.save();
    res.json({ id: campaign.id, mode_override: campaign.mode_override });
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ICP Profiles
router.get('/api/admin/icp-profiles', requireAdmin, handleListICPProfiles);
router.post('/api/admin/icp-profiles', requireAdmin, handleCreateICPProfile);
router.get('/api/admin/icp-profiles/:id', requireAdmin, handleGetICPProfile);
router.patch('/api/admin/icp-profiles/:id', requireAdmin, handleUpdateICPProfile);
router.delete('/api/admin/icp-profiles/:id', requireAdmin, handleDeleteICPProfile);
router.post('/api/admin/icp-profiles/:id/search', requireAdmin, handleSearchApolloFromProfile);
router.post('/api/admin/icp-profiles/:id/refresh-stats', requireAdmin, handleRefreshProfileStats);
router.get('/api/admin/icp-profiles/:id/recommendations', requireAdmin, handleGetProfileRecommendations);
router.post('/api/admin/icp-profiles/:id/apply-recommendation', requireAdmin, handleApplyRecommendation);
router.post('/api/admin/icp-profiles/:id/search-and-enroll', requireAdmin, handleSearchAndEnroll);
router.post('/api/admin/icp-profiles/:id/score-preview', requireAdmin, handleScorePreview);

// Apollo Integration
router.post('/api/admin/apollo/search', requireAdmin, handleApolloSearch);
router.post('/api/admin/apollo/import', requireAdmin, handleApolloImport);
router.post('/api/admin/apollo/enrich', requireAdmin, handleApolloEnrich);
router.get('/api/admin/apollo/quota', requireAdmin, handleApolloQuota);

// AI Preview
router.post('/api/admin/ai/preview', requireAdmin, handleAIPreview);

// Lead Recommendations (Apollo Lead Intelligence)
router.get('/api/admin/lead-recommendations', requireAdmin, handleListRecommendations);
router.get('/api/admin/lead-recommendations/stats', requireAdmin, handleGetRecommendationStats);
router.post('/api/admin/lead-recommendations/:id/approve', requireAdmin, handleApproveLeadRec);
router.post('/api/admin/lead-recommendations/:id/reject', requireAdmin, handleRejectLeadRec);
router.post('/api/admin/lead-recommendations/bulk-approve', requireAdmin, handleBulkApproveRecommendations);

// ── Autonomous Campaign Endpoints ────────────────────────────────────────

router.get('/api/admin/campaigns/:id/ramp-status', requireAdmin, async (req: Request, res: Response) => {
  try {
    const result = await getRampStatus(req.params.id as string);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/ramp-advance', requireAdmin, async (req: Request, res: Response) => {
  try {
    const rampState = await manualAdvanceRamp(req.params.id as string);
    res.json({ ok: true, ramp_state: rampState });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/api/admin/campaigns/:id/variants', requireAdmin, async (req: Request, res: Response) => {
  try {
    const variants = await CampaignVariant.findAll({
      where: { campaign_id: req.params.id as string },
      order: [['step_index', 'ASC'], ['variant_label', 'ASC']],
    });
    res.json(variants);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/variants/:vid/approve', requireAdmin, async (req: Request, res: Response) => {
  try {
    await approveVariant(req.params.vid as string);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/variants/:vid/reject', requireAdmin, async (req: Request, res: Response) => {
  try {
    await rejectVariant(req.params.vid as string);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/evolution/freeze', requireAdmin, async (req: Request, res: Response) => {
  try {
    await freezeEvolution(req.params.id as string);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/evolution/unfreeze', requireAdmin, async (req: Request, res: Response) => {
  try {
    await unfreezeEvolution(req.params.id as string);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ── Campaign Link Registry & Approval Workflow ──────────────────────────

router.post('/api/admin/campaigns/:id/submit-approval', requireAdmin, async (req: Request, res: Response) => {
  try {
    const campaign = await submitForApproval(req.params.id as string);
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/approve', requireAdmin, async (req: Request, res: Response) => {
  try {
    const adminId = (req as any).admin?.id || (req as any).user?.id;
    const campaign = await approveCampaign(req.params.id as string, adminId);
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/reject', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { reason } = req.body;
    const campaign = await rejectCampaign(req.params.id as string, reason || 'No reason provided');
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/go-live', requireAdmin, async (req: Request, res: Response) => {
  try {
    const campaign = await goLive(req.params.id as string);
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/pause-approval', requireAdmin, async (req: Request, res: Response) => {
  try {
    const campaign = await pauseCampaignApproval(req.params.id as string);
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/complete-approval', requireAdmin, async (req: Request, res: Response) => {
  try {
    const campaign = await completeCampaignApproval(req.params.id as string);
    res.json({ ok: true, campaign });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/api/admin/campaigns/:id/roi', requireAdmin, async (req: Request, res: Response) => {
  try {
    const roi = await getCampaignROI(req.params.id as string);
    res.json(roi);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/admin/campaigns/:id/tracking-link', requireAdmin, async (req: Request, res: Response) => {
  try {
    const Campaign = (await import('../../models/Campaign')).default;
    const campaign = await Campaign.findByPk(req.params.id as string);
    if (!campaign) { res.status(404).json({ error: 'Campaign not found' }); return; }
    res.json({ tracking_link: campaign.tracking_link || null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Campaign visitor drill-down — shows individual visitors with lead info
router.get('/api/admin/campaigns/:id/roi/details', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { sequelize } = require('../../config/database');
    const { QueryTypes } = require('sequelize');
    const details = await sequelize.query(`
      SELECT v.id AS visitor_id, v.first_seen_at, v.last_seen_at, v.total_sessions,
             v.utm_source, v.utm_medium, v.device_type, v.country,
             l.id AS lead_id, l.name AS lead_name, l.email AS lead_email,
             l.pipeline_stage, l.lead_score,
             COALESCE(MAX(vs.duration_seconds), 0)::int AS time_on_page,
             COALESCE(MAX(vs.event_count), 0)::int AS event_count,
             CASE WHEN MAX(vs.duration_seconds) > 30 OR MAX(vs.event_count) > 3 THEN true ELSE false END AS engaged
      FROM visitors v
      LEFT JOIN leads l ON l.id = v.lead_id
      LEFT JOIN visitor_sessions vs ON vs.visitor_id = v.id
      WHERE v.campaign_id = :campaignId
      GROUP BY v.id, v.first_seen_at, v.last_seen_at, v.total_sessions,
               v.utm_source, v.utm_medium, v.device_type, v.country,
               l.id, l.name, l.email, l.pipeline_stage, l.lead_score
      ORDER BY v.last_seen_at DESC
      LIMIT 100
    `, { replacements: { campaignId: req.params.id }, type: QueryTypes.SELECT });
    res.json({ visitors: details });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/admin/campaigns/:id/generate-link', requireAdmin, async (req: Request, res: Response) => {
  try {
    const link = await generateTrackedLink(req.params.id as string);
    res.json({ ok: true, tracking_link: link });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Scheduler safety controls live in schedulerControlRoutes.ts (controller
// pattern). Both registered the same routes; controller version wins.

// Dashboard campaign performance summary
router.get('/api/admin/dashboard/campaign-performance', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const { QueryTypes } = require('sequelize');
    const { sequelize } = require('../../config/database');
    const campaigns = await sequelize.query(`
      SELECT c.id, c.name, c.status,
        (SELECT COUNT(*) FROM campaign_leads cl WHERE cl.campaign_id = c.id AND cl.status = 'active') as active_leads,
        (SELECT COUNT(*) FROM communication_logs cl WHERE cl.campaign_id = c.id AND cl.channel = 'email') as total_emails,
        (SELECT COUNT(*) FROM communication_logs cl WHERE cl.campaign_id = c.id AND cl.channel = 'sms') as total_sms,
        (SELECT COUNT(*) FROM communication_logs cl WHERE cl.campaign_id = c.id AND cl.channel = 'voice') as total_voice,
        (SELECT COUNT(*) FROM interaction_outcomes io WHERE io.campaign_id = c.id AND io.outcome = 'opened') as opens,
        (SELECT COUNT(*) FROM interaction_outcomes io WHERE io.campaign_id = c.id AND io.outcome = 'clicked') as clicks,
        (SELECT COUNT(*) FROM interaction_outcomes io WHERE io.campaign_id = c.id AND io.outcome = 'replied') as replies,
        (SELECT COUNT(*) FROM interaction_outcomes io WHERE io.campaign_id = c.id AND io.outcome = 'bounced') as bounces,
        (SELECT COUNT(DISTINCT sc.id) FROM strategy_calls sc
          WHERE sc.status IN ('scheduled','completed')
          AND sc.lead_id IN (SELECT cl2.lead_id FROM campaign_leads cl2 WHERE cl2.campaign_id = c.id)
          AND c.id = (
            SELECT se2.campaign_id FROM scheduled_emails se2
            WHERE se2.lead_id = sc.lead_id AND se2.status = 'sent' AND se2.sent_at < sc.created_at
            ORDER BY se2.sent_at DESC LIMIT 1
          )
        ) as meetings_booked,
        (SELECT COUNT(DISTINCT v.id) FROM visitors v WHERE v.campaign_id = c.id::text) as visitors
      FROM campaigns c
      WHERE c.status = 'active'
      ORDER BY (SELECT COUNT(*) FROM communication_logs cl2 WHERE cl2.campaign_id = c.id AND cl2.created_at > NOW() - INTERVAL '7 days') DESC
      LIMIT 10
    `, { type: QueryTypes.SELECT });

    const rows = (campaigns as any[]).map(c => {
      const emails = parseInt(c.total_emails) || 0;
      const opens = parseInt(c.opens) || 0;
      const clicks = parseInt(c.clicks) || 0;
      return {
        id: c.id,
        name: c.name,
        active_leads: parseInt(c.active_leads) || 0,
        channels: {
          email: emails,
          sms: parseInt(c.total_sms) || 0,
          voice: parseInt(c.total_voice) || 0,
        },
        open_rate: emails > 0 ? Math.round((opens / emails) * 1000) / 10 : 0,
        click_rate: emails > 0 ? Math.round((clicks / emails) * 1000) / 10 : 0,
        replies: parseInt(c.replies) || 0,
        bounces: parseInt(c.bounces) || 0,
        meetings_booked: parseInt(c.meetings_booked) || 0,
        visitors: parseInt(c.visitors) || 0,
      };
    });

    res.json({ campaigns: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/admin/campaigns/launch-readiness', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const { getLaunchReadiness } = require('../../services/schedulerService');
    const readiness = await getLaunchReadiness();
    res.json(readiness);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
