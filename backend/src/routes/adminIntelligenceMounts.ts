import { Router } from 'express';
import campaignRoutes from './admin/campaignRoutes';
import insightRoutes from './admin/insightRoutes';
import settingsRoutes from './admin/settingsRoutes';
import acceleratorRoutes from './admin/acceleratorRoutes';
import flotationIntakeRoutes from './admin/flotationIntakeRoutes';
import enterpriseClientsRoutes from './admin/enterpriseClientsRoutes';
import enterpriseClientPlanRoutes from './admin/enterpriseClientPlanRoutes';
import revenueHubRoutes from './admin/revenueHubRoutes';
import revenueHubTodayRoutes from './admin/revenueHubTodayRoutes';
import needsYouRoutes from './admin/needsYouRoutes';
import enterpriseClientPortalRoutes from './admin/enterpriseClientPortalRoutes';
import enterpriseClientPortalFileRoutes from './admin/enterpriseClientPortalFileRoutes';
import enterpriseClientPortalMeetingRoutes from './admin/enterpriseClientPortalMeetingRoutes';
import enterpriseClientPortalTeamRoutes from './admin/enterpriseClientPortalTeamRoutes';
import enterpriseClientPortalDiscoveryRoutes from './admin/enterpriseClientPortalDiscoveryRoutes';
import enterpriseClientPortalProposalRoutes from './admin/enterpriseClientPortalProposalRoutes';
import enterpriseClientPortalDecisionRoutes from './admin/enterpriseClientPortalDecisionRoutes';
import enterpriseClientPortalIssueRoutes from './admin/enterpriseClientPortalIssueRoutes';
import enterpriseClientPortalBillingRoutes from './admin/enterpriseClientPortalBillingRoutes';
import enterpriseClientPortalTrainingRoutes from './admin/enterpriseClientPortalTrainingRoutes';
import enterpriseClientPortalBuildsRoutes from './admin/enterpriseClientPortalBuildsRoutes';
import kbRoutes from './admin/kbRoutes';
import orchestrationRoutes from './admin/orchestrationRoutes';
import orchestrationHealthAgentRoutes from './admin/orchestrationHealthAgentRoutes';
import timelineAdminRoutes from './admin/timelineAdminRoutes';
import componentRoutes from './admin/componentRoutes';
import presentationStudioRoutes from './admin/presentationStudioRoutes';
import composerRoutes from './admin/composerRoutes';
import feedControlRoutes from './admin/feedControlRoutes';
import intelRoutes from './admin/intelRoutes';
import opsCenterRoutes from './admin/opsCenterRoutes';
import workforceRoutes from './admin/workforceRoutes';
import agentEffectiveAccessRoutes from './admin/agentEffectiveAccessRoutes';
import enterpriseIntelligenceRoutes from './admin/enterpriseIntelligenceRoutes';
import aiOpsRoutes from './admin/aiOpsRoutes';
import killSwitchRestoreRoutes from './admin/killSwitchRestoreRoutes';
import intelligenceRoutes from './admin/intelligenceRoutes';
import campaignTestRoutes from './admin/campaignTestRoutes';
import campaignSimulationRoutes from './admin/campaignSimulationRoutes';
import marketingRoutes from './admin/marketingRoutes';
import governanceRoutes from './admin/governanceRoutes';
import campaignIntelligenceRoutes from './admin/campaignIntelligenceRoutes';
import alumniRoutes from './admin/alumniRoutes';
import autonomyRoutes from './admin/autonomyRoutes';
import companyRoutes from './admin/companyRoutes';
import automationRoutes from './admin/automationRoutes';
import platformOperationsRoutes from './admin/platformOperationsRoutes';
import coryRoutes from './admin/coryRoutes';
import departmentIntelligenceRoutes from './admin/departmentIntelligenceRoutes';
import websiteIntelligenceRoutes from './admin/websiteIntelligenceRoutes';

/**
 * 33 admin sub-routers moved verbatim, in their original order, out of routes/adminRoutes.ts (AO2.1, 2026-11-28) so
 * that file stays under the 500-line ceiling. adminRoutes.ts mounts this router at the exact position the block held,
 * below router.use(mgmtSectionGate), so every route here keeps its section scoping and its relative mount order.
 * Each router carries its own guard; this file declares no routes.
 */
const router = Router();
router.use(campaignRoutes);
router.use(insightRoutes);
router.use(settingsRoutes);
router.use(acceleratorRoutes);
router.use(flotationIntakeRoutes);
// W32: Enterprise clients, from Book a demo pilot to signed.
router.use(enterpriseClientsRoutes);
// 2026-12-29: a client's build plan: review, notes, build again, approve, rebuild the pages.
router.use(enterpriseClientPlanRoutes);
// RV2.1: the Revenue workspace summary (requireAdmin, then requireAnyRevenueSection; AGNOSTIC in the gate).
router.use(revenueHubRoutes);
router.use(revenueHubTodayRoutes);
// AN3.1: the sidebar's Needs you counts (requireAdmin, then a per-row gate in the service; AGNOSTIC in the gate).
router.use(needsYouRoutes);
// EP1.1: the staff side of the Enterprise Client Portal (per-client switch, then each screen's editor).
router.use(enterpriseClientPortalRoutes);
// EP1.5: the staff side of client Files and requests (same guards).
router.use(enterpriseClientPortalFileRoutes);
// EP1.6: the staff side of client meetings and recaps (same guards).
router.use(enterpriseClientPortalMeetingRoutes);
// EP1.7: the staff side of client Team and access (same guards).
router.use(enterpriseClientPortalTeamRoutes);
// EP2.1: the staff side of client Discovery questions (same guards).
router.use(enterpriseClientPortalDiscoveryRoutes);
// EP2.2: the staff side of the client Proposal room (same guards; publishing does not need requireAli).
router.use(enterpriseClientPortalProposalRoutes);
// EP2.4: the staff side of the client Decision log (same guards).
router.use(enterpriseClientPortalDecisionRoutes);
// EP2.5: the staff side of client Feedback and issues (same guards).
router.use(enterpriseClientPortalIssueRoutes);
// EP3.1: the staff side of client Contract and billing (same guards).
router.use(enterpriseClientPortalBillingRoutes);
// EP3.2: the staff side of client AI training seats (same guards).
router.use(enterpriseClientPortalTrainingRoutes);
router.use(enterpriseClientPortalBuildsRoutes);
router.use(kbRoutes);
// Change request 64c609ba: the read-only Orchestration Health agent view (one GET).
router.use(orchestrationHealthAgentRoutes);
router.use(orchestrationRoutes);
router.use(timelineAdminRoutes);
router.use(componentRoutes);
// Presentation Studio instructor controls. Behind PRESENTATION_STUDIO_ENABLED, so with
// the flag off these 404 exactly as if they did not exist.
router.use(presentationStudioRoutes);
router.use(composerRoutes);
router.use(feedControlRoutes);
router.use(intelRoutes);
router.use(opsCenterRoutes);
router.use(workforceRoutes);
router.use(agentEffectiveAccessRoutes);
router.use(enterpriseIntelligenceRoutes);
router.use(aiOpsRoutes);
router.use(killSwitchRestoreRoutes); // stop-guard R2: person-driven restore of held campaign messages
router.use(intelligenceRoutes);
router.use(campaignTestRoutes);
router.use(campaignSimulationRoutes);
router.use(marketingRoutes);
router.use(governanceRoutes);
router.use(campaignIntelligenceRoutes);
router.use(alumniRoutes);
router.use(autonomyRoutes);
router.use(companyRoutes);
router.use(automationRoutes);
router.use(platformOperationsRoutes);
router.use(coryRoutes);
router.use(departmentIntelligenceRoutes);
router.use(websiteIntelligenceRoutes);

export default router;
