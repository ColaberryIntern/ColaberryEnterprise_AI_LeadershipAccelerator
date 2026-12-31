import { Router } from 'express';
import { auditMiddleware } from '../middlewares/auditMiddleware';
import { requireAdmin, requireSection } from '../middlewares/authMiddleware';
import { mgmtSectionGate } from '../middlewares/mgmtSectionGate';
import { caseStudySurfaceLabGate } from '../middlewares/caseStudySurfaceLabGate';
import authRoutes from './admin/authRoutes';
import hqPresenceRoutes from './admin/hqPresenceRoutes';
import voiceStudioRoutes from './admin/voiceStudioRoutes';
import cohortRoutes from './admin/cohortRoutes';
import peopleRoutes from './admin/peopleRoutes';
import personProfileRoutes from './admin/personProfileRoutes';
import leadRoutes from './admin/leadRoutes';
import organizationRoutes from './admin/organizationRoutes';
import brandRoutes from './admin/brandRoutes';
import contentComposerRoutes from './admin/contentComposerRoutes';
import landingPageRoutes from './admin/landingPageRoutes';
import marketingBugReportRoutes from './admin/marketingBugReportRoutes';
import publishingRoutes from './admin/publishingRoutes';
import channelAccountRoutes from './admin/channelAccountRoutes';
import contentMediaRoutes from './admin/contentMediaRoutes';
import contentLibraryRoutes from './admin/contentLibraryRoutes';
import linkedInConnectRoutes from './admin/linkedInConnectRoutes';
import marketingConnectRoutes from './admin/marketingConnectRoutes';
import { mountBrandContent } from './admin/brandContentMount';
import caseStudyAdminRoutes from './admin/caseStudyAdminRoutes';
import caseStudyStudioRoutes from './admin/caseStudyStudioRoutes';
import caseStudyMetricRoutes from './admin/caseStudyMetricRoutes';
import explorerGrowthRoutes from './admin/explorerGrowthRoutes';
import explorerKnowledgeRoutes from './admin/explorerKnowledgeRoutes';
import explorerKnowledgeReviewRoutes from './admin/explorerKnowledgeReviewRoutes';
import growthJourneyStatusRoutes from './admin/growthJourneyStatusRoutes';
import growthJourneyReadRoutes from './admin/growthJourneyReadRoutes';
import growthJourneyRoutes from './admin/growthJourneyRoutes';
import admissionsRoutes from './admin/admissionsRoutes';
import mayaCapabilityRoutes from './admin/mayaCapabilityRoutes';
import mayaOutboundRoutes from './admin/mayaOutboundRoutes';
import mayaOutboundHistoryRoutes from './admin/mayaOutboundHistoryRoutes';
import mayaAutomationMounts from './admin/mayaAutomationMounts'; // go-live console + Explorer auto-approval
import growthJourneyContentApprovalRoutes from './admin/growthJourneyContentApprovalRoutes';
import agentDomainRoutes from './admin/agentDomainRoutes';
import agentDomainCandidateRoutes from './admin/agentDomainCandidateRoutes';
import builderPathBoardRoutes from './admin/builderPathBoardRoutes';
import agentNudgeRoutes from './admin/agentNudgeRoutes';
import internNudgeRoutes from './admin/internNudgeRoutes';
import internArtifactRoutes from './admin/internArtifactRoutes';
import internVideoRoutes from './admin/internVideoRoutes';
import agentDisplayNameRoutes from './admin/agentDisplayNameRoutes';
import agentChangeRequestRoutes from './admin/agentChangeRequestRoutes';
import toolRequestDecisionRoutes from './admin/toolRequestDecisionRoutes';
import toolRequestPackageRoutes from './admin/toolRequestPackageRoutes';
import productFeatureRoutes from './admin/productFeatureRoutes';
import capabilityBoardRoutes from './admin/capabilityBoardRoutes';
import capabilityConfirmationRoutes from './admin/capabilityConfirmationRoutes';
import toolScaffoldRoutes from './admin/toolScaffoldRoutes';
import toolRequestConversationRoutes from './admin/toolRequestConversationRoutes';
import agentToolGrantRoutes from './admin/agentToolGrantRoutes';
import assignExistingToolRoutes from './admin/assignExistingToolRoutes';
import toolRequestDraftRoutes from './admin/toolRequestDraftRoutes';
import agentBugReportRoutes from './admin/agentBugReportRoutes';
import capabilityInstructionRoutes from './admin/capabilityInstructionRoutes';
import ticketRoutes from './admin/ticketRoutes';
import previewRoutes from './admin/previewRoutes';
import alertRoutes from './admin/alertRoutes';
import careerReviewRoutes from './admin/careerReviewRoutes';
import openclawRoutes from './admin/openclawRoutes';
import skoolHoldRoutes from './admin/skoolHoldRoutes';
import reportingRoutes from './admin/reportingRoutes';
import governanceCenterRoutes from './admin/governanceCenterRoutes';
import executiveAwarenessRoutes from './admin/executiveAwarenessRoutes';
import strategicIntelligenceRoutes from './admin/strategicIntelligenceRoutes';
import securityRoutes from './admin/securityRoutes';
import deploymentRoutes from './admin/deploymentRoutes';
import schedulerControlRoutes from './admin/schedulerControlRoutes';
import agentGovernanceRoutes from './admin/agentGovernanceRoutes';
import agentOrphanRoutes from './admin/agentOrphanRoutes';
import projectOverviewRoutes from './admin/projectOverviewRoutes';
import projectDemoLinkRoutes from './admin/projectDemoLinkRoutes';
import previewStackRoutes from './admin/previewStackRoutes';
import testSetupRoutes from './admin/testSetupRoutes';
import productionCleanupRoutes from './admin/productionCleanupRoute';
import productionActivationRoutes from './admin/productionActivationRoute';
import campaignDiagnosticsRoutes from './admin/campaignDiagnosticsRoutes';
import visitorFlowRoutes from './admin/visitorFlowRoutes';
import marketingFunnelRoutes from './admin/marketingFunnelRoutes';
import openHouseAttendeeRoutes from './admin/openHouseAttendeeRoutes';
import adSpendRoutes from './admin/adSpendRoutes';
import mayaBrainRoutes from './admin/mayaBrainRoutes';
import artifactRelationshipRoutes from './admin/artifactRelationshipRoutes';
import dashboardRoutes from './admin/dashboardRoutes';
import communicationRoutes from './admin/communicationRoutes';
import businessProcessRoutes from './admin/businessProcessRoutes';
import capabilityAgentRoutes from './admin/capabilityAgentRoutes';
import userJourneyMapsRoutes from './admin/userJourneyMapsRoutes';
import roleRoutes from './admin/roleRoutes';
import implementationStrategyRoutes from './admin/implementationStrategyRoutes';
import visitorAnalyticsRoutes from './admin/visitorAnalyticsRoutes';
import inboxRoutes from './admin/inboxRoutes';
import inboxCaseRoutes from './admin/inboxCaseRoutes';
import inboxZeroRoutes from './admin/inboxZeroRoutes';
import missedOpportunitiesRoutes from './admin/missedOpportunitiesRoutes';
import contentQueueRoutes from './admin/contentQueueRoutes';
import sourceRoutes from './admin/sourceRoutes';
import refundRoutes from './admin/refundRoutes';
import commercializationRoutes from './admin/commercializationRoutes';
import formDefinitionRoutes from './admin/formDefinitionRoutes';
import routingRuleRoutes from './admin/routingRuleRoutes';
import ingestLogRoutes from './admin/ingestLogRoutes';
import workLedgerRoutes from './admin/workLedgerRoutes';
import agentDetailRoutes from './admin/agentDetailRoutes';
import agentRoleCharterRoutes from './admin/agentRoleCharterRoutes';
import reeseBehaviourSwitchRoutes from './admin/reeseBehaviourSwitchRoutes';
import managerDirectiveRoutes from './admin/managerDirectiveRoutes';
import managerInboxRoutes from './admin/managerInboxRoutes';
import agentEmailInboxRoutes from './admin/agentEmailInboxRoutes';
import approvalRequestRoutes from './admin/approvalRequestRoutes';
import agentManagerConversationRoutes from './admin/agentManagerConversationRoutes';
import agentGoalRoutes from './admin/agentGoalRoutes';
import agentOneOnOneRoutes from './admin/agentOneOnOneRoutes';
import agentReportSubscriptionRoutes from './admin/agentReportSubscriptionRoutes';
import agentMemoryProposalRoutes from './admin/agentMemoryProposalRoutes';
import agentExplainabilityRoutes from './admin/agentExplainabilityRoutes';
import agentBuilderAgreementsRoutes from './admin/agentBuilderAgreementsRoutes';
import domainToolRunRoutes from './admin/domainToolRunRoutes';
import domainToolRunBatchRoutes from './admin/domainToolRunBatchRoutes';
import generatorRoutes from './admin/generatorRoutes';
import autonomousIngestRoutes from './admin/autonomousRoutes';
import automatedReportsRoutes from './admin/automatedReportsRoutes';
import opsRoutes from './admin/opsRoutes';
import cbSystemRoutes from './admin/cbSystemRoutes';
import anthropicRoutes from './admin/anthropicRoutes';
import qrAnalyticsRoutes from './admin/qrAnalyticsRoutes';
import mentorReviewRoutes from './admin/mentorReviewRoutes';
import trustRoutes from './admin/trustRoutes';
import communityModerationRoutes from './admin/communityModerationRoutes';
import communityMemberRoutes from './admin/communityMemberRoutes';
import podcastRoutes from './admin/podcastRoutes';
import studentStoryRoutes from './admin/studentStoryRoutes';
import internshipAdminRoutes from './admin/internshipRoutes';
import factoryAdminRoutes from './admin/factoryRoutes';
import projectLifecycleRoutes from './admin/projectLifecycleRoutes';
import projectLifecycleReviewRoutes from './admin/projectLifecycleReviewRoutes';
// Which case study evidences which service. Its own router rather than more handlers in factoryRoutes, which is
// already past the 500-line ceiling; the route prefixes still live under /api/admin/factory/.
import caseStudyServiceLinkRoutes from './admin/caseStudyServiceLinkRoutes';
import caseStudyOutsideIntakeRoutes from './admin/caseStudyOutsideIntakeRoutes';
import caseStudySourceFileRoutes from './admin/caseStudySourceFileRoutes';
import serviceProposalRoutes from './admin/serviceProposalRoutes';
import serviceGapRoutes from './admin/serviceGapRoutes';
import caseStudyFinderRoutes from './admin/caseStudyFinderRoutes';
import serviceEvidenceSummaryRoutes from './admin/serviceEvidenceSummaryRoutes';
// What Colaberry SELLS, as opposed to what it CAN DO. Its own router for the same reason as the two above:
// factoryRoutes.ts is past the 500-line ceiling. Route prefixes stay under /api/admin/factory/.
import commercialOfferRoutes from './admin/commercialOfferRoutes';
// The flow diagram and the delivery stories: the two stages built on a settled decomposition that
// nothing called until L10.9. Its own router for the same reason as the line above.
import factoryDownstreamRoutes from './admin/factoryDownstreamRoutes';
import govQualificationRoutes from './admin/govQualificationRoutes';
import govCheckNowRoutes from './admin/govCheckNowRoutes';
import govContractsRoutes from './admin/govContractsRoutes';
import govSharathSectionRoutes from './admin/govSharathSectionRoutes'; // GV2.2: the gov proposals lead's section
import govContractVisibilityRoutes from './admin/govContractVisibilityRoutes';
import placementRoutes from './admin/placementRoutes';
import careerDeskRoutes from './admin/careerDeskRoutes';
import commsHubRoutes from './admin/commsHubRoutes';
import admissionsOpsRoutes from './admin/admissionsOpsRoutes';
import leadQueueRoutes from './admin/leadQueueRoutes';
import govProposalSourceRoutes from './admin/govProposalSourceRoutes';
import govCompanyDossierRoutes from './admin/govCompanyDossierRoutes';
import agentFactoryRoutes from './admin/agentFactoryRoutes';
import certPrepAdminRoutes from './admin/certPrepAdminRoutes';
import certificationAdminRoutes from './admin/certificationAdminRoutes';
import checklistRoutes from './admin/checklistRoutes';
import discordOfficeBotRoutes from './admin/discordOfficeBotRoutes';
import adminIntelligenceMounts from './adminIntelligenceMounts';

const router = Router();

router.use(auditMiddleware);
// RBAC: global section gate. Caps bridge-minted scoped mgmt roles (curriculum,
// revenue, admissions, support) to their allowed sections by request path.
// Legacy admins and owner pass untouched; runs before every admin sub-router.
router.use(mgmtSectionGate);
router.use(authRoutes);
router.use(hqPresenceRoutes); // Campus HQ heartbeat: section-agnostic in mgmtSectionGate (the caller's own presence)
router.use(voiceStudioRoutes); // Voice AI Studio Test Lab (VS2.5): absent unless VOICE_TEST_ENABLED; requireAdmin per route
router.use(cohortRoutes);
router.use(personProfileRoutes);
router.use(peopleRoutes);
router.use(leadRoutes);
router.use(organizationRoutes);
router.use(brandRoutes);
router.use(contentComposerRoutes);
// Landing page authoring: the destinations the composer points campaigns at.
router.use(landingPageRoutes);
router.use(marketingBugReportRoutes);
router.use(publishingRoutes);
router.use(channelAccountRoutes);
router.use(contentMediaRoutes);
// The media LIBRARY (LIB-2): list/search, save a link, upload a file that belongs to no post
// yet, edit, archive, and attach something already saved. After contentMediaRoutes because it
// shares that file's conventions and reuses its service.
router.use(contentLibraryRoutes);
router.use(linkedInConnectRoutes);
router.use(marketingConnectRoutes);
// Brand Content Engine (BE1.4): mounted only while BRAND_CONTENT_ENGINE_ENABLED is on. Must stay ABOVE the
// routers with a bare router.use(requireAdmin) (adminIntelligenceMounts, ticket, preview, alert routes), so an
// unmounted path answers 404 with a session and 401 without. Pinned by brandContentProgramRoutes.test.ts.
mountBrandContent(router);
// Case Study OS admin surface. Every path is fully qualified
// (/api/admin/case-studies/...) and carries requireAdmin per route, so its
// position among the sibling sub-routers is not load-bearing — but it MUST stay
// below router.use(mgmtSectionGate) above, or scoped management roles bypass the
// section check entirely. Its PATH_SECTION entry maps it to 'program', the same
// section /api/admin/projects uses: a Case Study is the publishable projection
// of a Project, so the roles that manage Projects manage these.
// Case Study four-lens surface lab — the ONLY code path in the system that
// renders a non-enterprise surface. Mounted PATH-SCOPED, above the sub-router it
// guards, and deliberately not as `router.use(gate)` inside
// caseStudyAdminRoutes: sub-routers here mount with no path prefix, so an
// unscoped guard inside one applies to every later router's paths as well. That
// has already caused a production outage in this repo.
//
// `requireAdmin` is repeated here rather than relied upon from the sub-router
// because middleware on this mount runs BEFORE the route's own guards, and the
// lab gate needs `req.admin.sub` to exist. It is scoped to this one path, so it
// cannot leak onto a sibling.
//
// It refuses a REQUEST, not a route: an `enterprise` preview, and every other
// Case Study admin call, passes through untouched.
router.use('/api/admin/case-studies/:id/preview', requireAdmin, caseStudySurfaceLabGate);
router.use(caseStudyAdminRoutes);
// Story Studio authoring routes. A SIBLING of the review-desk router rather than
// growth inside it: that file is what a reviewer can do, this one is what an
// author can do, and keeping the two route tables separately readable is worth
// more than one import. Mounted identically — no path prefix, `requireAdmin` on
// each route individually — and every path sits under `/api/admin/case-studies`,
// so `mgmtSectionGate`'s existing `program` row already covers them. A new
// prefix would be deny-by-default for every scoped management role while legacy
// admin passed, which is a surface that half-works and looks fine.
router.use(caseStudyStudioRoutes);
// Case Study metric runs. A THIRD sibling for the same reason the first two are
// apart: the review desk is what a reviewer can do, Story Studio is what an
// author can do, and this is what an operator can MEASURE. It is also the only
// one of the three whose routes spend GitHub quota, which is worth being able to
// see in one route table. Mounted identically — no path prefix, `requireAdmin`
// on each route individually — and every path sits under
// `/api/admin/case-studies`, so `mgmtSectionGate`'s existing `program` row
// already covers it.
router.use(caseStudyMetricRoutes);
// Explorer Growth OS Command Center (spec 27). Mounted like every sibling: no
// path prefix here, because the sub-router declares full /api/admin paths and
// carries its own PATH-SCOPED requireAdmin. Its paths sit under
// /api/admin/explorer-growth, which mgmtSectionGate classifies as campaigns
// (see the PATH_SECTION row) - a new prefix left unmapped would be
// deny-by-default for every scoped management role while legacy admin passed,
// which is a surface that half-works and looks fine.
router.use(explorerGrowthRoutes);
// Knowledge ingestion is its OWN router so explorerGrowthRoutes keeps its pinned "exactly
// which routes are mutating" contract at full strength - an upload route added there would
// have to loosen that count, and a loosened pin protects less for every change after it.
// No new PATH_SECTION row is needed: mgmtSectionGate matches on prefix, so
// /api/admin/explorer-growth/knowledge inherits the explorer-growth row above.
router.use(explorerKnowledgeRoutes);
// Review is a THIRD router for the same reason ingestion was a second one: that file pins
// itself to exactly one route, and the review writes are the ones that CAN make a document
// quotable. Keeping them apart is what lets each router's safety claim stay testable -
// "nothing this writes can reach a learner" for ingestion, and "these are the only writes
// that can" for review. Same prefix, so it inherits the same mgmtSectionGate row.
router.use(explorerKnowledgeReviewRoutes);
// MUST STAY ABOVE `growthJourneyRoutes` (Phase 6, T604). That router applies
// `requireGrowthJourneyEnabled` over the whole /api/admin/growth-journey prefix, so the status
// registry - the one surface an operator needs BEFORE the master flag is on - escapes the 404
// only from in front of it. Express matches in mount order; `adminRoutes.order.test.ts` pins
// these two lines' relative position, and the status access suite proves the consequence.
router.use(growthJourneyStatusRoutes);
// The performance reads (T605) carry the master flag themselves, so their position relative to
// `growthJourneyRoutes` DOES matter as of T607: the read router owns `/handoffs/policies` and
// `/handoffs/ownership`, which `growthJourneyRoutes` would otherwise swallow with its
// `/handoffs/:id`. It must stay above. (Before T607 either order answered the same, which is what
// the previous note said.) They
// sit here so the three journey routers read in one place: status (always), performance, queues.
router.use(growthJourneyReadRoutes);
router.use(growthJourneyRoutes);
// 33 intelligence, campaign and program routers, moved verbatim and in order into their own module (AO2.1)
// so this file stays under the 500-line ceiling. Same mount position, below mgmtSectionGate.
router.use(adminIntelligenceMounts);
router.use(admissionsRoutes);
router.use(mayaCapabilityRoutes); // M37: Maya shadow-to-live switch
// The review queue where every message Maya composes for a real person waits for Ali's decision,
// and the one payload the /admin/maya go-live console reads. Both below router.use(mgmtSectionGate)
// with the rest, because a sub-router mounted above it escapes section scoping.
router.use(mayaOutboundRoutes);
// What was already decided, and the state of every automation control. Read-only, both of them.
// Its paths are `outbound-history` and `outbound-automation`, NOT children of `/outbound/`, so
// they cannot be captured by `/outbound/:id` above whichever order these two end up in.
router.use(mayaOutboundHistoryRoutes);
router.use(mayaAutomationMounts);
router.use(growthJourneyContentApprovalRoutes); // R2: content approval from the admin Content tab
// The ten AI employee domain projects. Read-only; every route carries its own
// requireSection guard, because the repo's route-auth lint is per FILE not per route.
router.use(agentDomainRoutes);
// The capability candidate list. A separate router from agentDomainRoutes, which is read-only by
// charter, because three of these four routes WRITE. Same self-scoping, its own PATH_SECTION row.
router.use(agentDomainCandidateRoutes);
// The owner's cross-builder board. Read-only, and `requireAdmin` rather than a section,
// because it returns all ten domains by design.
router.use(builderPathBoardRoutes);
// Nudges to the agent builders. Separate from the line above because these SEND, while
// agentDomainRoutes is read-only by charter, and because the recipient's name and address make
// this an `internship` grant rather than a `program` one.
router.use(agentNudgeRoutes);
router.use(internNudgeRoutes);
// One published intern artifact, for the viewer the Internship Report links to (section internship).
router.use(internArtifactRoutes);
router.use(internVideoRoutes);
// AF10.6: an intern naming their own agent. Separate from agentDomainRoutes for the same reason
// as the line above -- that router is read-only by charter and this one writes -- but on the
// narrower `dashboard` grant, because it carries no builder name or address.
router.use(agentDisplayNameRoutes);
router.use(agentChangeRequestRoutes);
// AF11.3: the tool-request review console. Its own router rather than a pair of handlers added
// to the line above, because that one is `requireSection('dashboard')` on its filing half and
// these two are `requireAdmin` on both -- settling a tool grant is not something the section
// every mgmt role carries should reach.
router.use(toolRequestDecisionRoutes);
// AF11.8. The ten-block decision package: the argument a request carries before it reaches a
// human. Sits under the same /agent-domain-tool-requests prefix, so the section gate already
// covers it.
router.use(toolRequestPackageRoutes);
// AF11.9. The builder's front door: can the product already do this? Read-only, files nothing.
router.use(productFeatureRoutes);
// AF11.10. The five-column board. Read-only: every column is derived, so there is nothing here
// that could write a stage.
router.use(capabilityBoardRoutes);
// AF11.0. The confirmation step's door. The service, contract, model and table all shipped with
// AF11.0; nothing ever called the service, so the table stayed empty and every tool grant was
// refused `capability_not_confirmed`. One insert, no grant, no agent touched.
router.use(capabilityConfirmationRoutes);
// AF11.6. The schema, stub and failing test an approved request emits. A read: it writes no
// file, registers nothing and deploys nothing.
router.use(toolScaffoldRoutes);
// Agent Tools Phase 2: the per-agent request pipeline and the conversation on a request.
router.use(toolRequestConversationRoutes);
router.use(agentToolGrantRoutes);
router.use(assignExistingToolRoutes);
// AF11.12 — the drafter. Mounted beside the rest of the tool-request subtree; its own file
// because the decision files are pinned by name. Section gate: dashboard, declared before the
// broad program row.
router.use(toolRequestDraftRoutes);
router.use(agentBugReportRoutes);
// AF11.14 — the standing instructions attached to a capability. requireAdmin, not a builder
// section: these are the conditions on an approval, not something the requester writes.
router.use(capabilityInstructionRoutes);
router.use(ticketRoutes);
router.use(previewRoutes);
router.use(alertRoutes);
router.use(careerReviewRoutes);
router.use(openclawRoutes);
router.use(skoolHoldRoutes); // stop-guard R3: a person releases a kill-switch-held Skool post
router.use(reportingRoutes);
router.use(governanceCenterRoutes);
router.use(executiveAwarenessRoutes);
router.use(strategicIntelligenceRoutes);
router.use(securityRoutes);
router.use(deploymentRoutes);
router.use(schedulerControlRoutes);
router.use(agentGovernanceRoutes);
router.use(agentOrphanRoutes);
// BEFORE projectOverviewRoutes, which declares `/api/admin/projects/:projectId/...` patterns.
// `/demos` is a single segment and collides with none of them today, but Express matches in
// registration order and a future `/api/admin/projects/:id` would swallow this path silently.
router.use(projectDemoLinkRoutes);
router.use(projectOverviewRoutes);
router.use(previewStackRoutes);
router.use(testSetupRoutes);
router.use(productionCleanupRoutes);
router.use(productionActivationRoutes);
router.use(campaignDiagnosticsRoutes);
router.use(visitorFlowRoutes);
router.use(marketingFunnelRoutes);
router.use(openHouseAttendeeRoutes);
router.use(adSpendRoutes);
router.use(mayaBrainRoutes);
router.use(artifactRelationshipRoutes);
router.use(dashboardRoutes);
router.use(communicationRoutes);
router.use(businessProcessRoutes);
router.use(capabilityAgentRoutes);
router.use(userJourneyMapsRoutes);
router.use(roleRoutes);
router.use(implementationStrategyRoutes);
router.use(visitorAnalyticsRoutes);
// RBAC: the Inbox & Content section is excluded for mgmt 'admin' (Kes) and every
// scoped role — enforced server-side (not just hidden in the nav). Path-scoped so
// it runs only for these prefixes, before each sub-router's own requireAdmin.
router.use('/api/admin/inbox', requireSection('inbox_content'));
router.use('/api/admin/content-queue', requireSection('inbox_content'));
router.use(inboxRoutes);
// Inbox Intel — Case Resolution Engine: mounted under the same /api/admin/inbox
// prefix, so it inherits the requireSection('inbox_content') gate above.
router.use(inboxCaseRoutes);
// /inbox-zero operator console API: same /api/admin/inbox prefix, same section gate.
router.use(inboxZeroRoutes);
router.use(missedOpportunitiesRoutes);
router.use(contentQueueRoutes);
router.use(sourceRoutes);
router.use(refundRoutes);
// Commercialization Command Center (C8.2). Read-only; its prefix is classified
// 'revenue' in mgmtSectionGate PATH_SECTION, mounted in this same change.
router.use(commercializationRoutes);
router.use(podcastRoutes);
router.use(formDefinitionRoutes);
router.use(routingRuleRoutes);
router.use(ingestLogRoutes);
router.use(workLedgerRoutes);
router.use(agentDetailRoutes);
router.use(agentRoleCharterRoutes);
router.use(reeseBehaviourSwitchRoutes);
router.use(managerDirectiveRoutes);
router.use(managerInboxRoutes);
// The agent's correspondence, beside her decision inbox above. Distinct paths (`/email` vs
// `/inbox`) so neither surface reads as the other.
router.use(agentEmailInboxRoutes);
router.use(approvalRequestRoutes);
router.use(agentManagerConversationRoutes);
router.use(agentGoalRoutes);
router.use(agentOneOnOneRoutes);
router.use(agentReportSubscriptionRoutes);
router.use(agentMemoryProposalRoutes);
router.use(agentExplainabilityRoutes);
router.use(agentBuilderAgreementsRoutes);
// CC-20261203-q7dn: run a domain agent's tool from its page; records person vs machine.
router.use(domainToolRunRoutes);
router.use(domainToolRunBatchRoutes);
router.use(generatorRoutes);
router.use(autonomousIngestRoutes);
router.use(automatedReportsRoutes);
router.use(opsRoutes);
router.use(cbSystemRoutes);
router.use(anthropicRoutes);
router.use(qrAnalyticsRoutes);
router.use(mentorReviewRoutes);
router.use(trustRoutes);
router.use(communityModerationRoutes);
router.use(communityMemberRoutes);
router.use(studentStoryRoutes);
// AI Internship review queue. Its path prefix is registered in
// mgmtSectionGate's PATH_SECTION under 'internship' — without that row the
// gate is deny-by-default and Dhee's 'admissions' token 403s on every call.
router.use(internshipAdminRoutes);
router.use(factoryAdminRoutes);
router.use(projectLifecycleRoutes);
router.use(projectLifecycleReviewRoutes);
router.use(caseStudyServiceLinkRoutes);
// Outside case-study intake + the Intake queue (Services Upgrade SV1). Under /api/admin/factory, so mgmtSectionGate's
// '/api/admin/factory' -> 'program' prefix row covers it; every route also carries requireSection('program').
router.use(caseStudyOutsideIntakeRoutes);
// The original document behind an outside case study, read-only (Our Services side panel). Same 'program' gate.
router.use(caseStudySourceFileRoutes);
// Propose a growth service from a case study; promote growth -> active with proof (Services Upgrade SV1).
router.use(serviceProposalRoutes);
// AI Service Gap Detector: advisory recommendations per unlinked case study, batch runs, review (Services Upgrade GD1).
router.use(serviceGapRoutes);
router.use(caseStudyFinderRoutes);
// Read-only evidence summary feed for Our Services (Services Upgrade SV2). Under /api/admin/factory -> 'program';
// the route also carries requireSection('program').
router.use(serviceEvidenceSummaryRoutes);
// The commercial offer catalog (/api/admin/factory/offers*). Under /api/admin/factory, so mgmtSectionGate's
// existing prefix row maps it to 'program'; every route also carries requireSection('program') itself.
// This mount is what makes a price enterable at all: the offers table was created empty in the previous
// change and nothing could fill it, so every agreed figure lived in a local document.
router.use(commercialOfferRoutes);
// Nested under /api/admin/factory/contract/:id/, so mgmtSectionGate's existing
// '/api/admin/factory' -> 'program' PREFIX row already covers these too.
router.use(factoryDownstreamRoutes);
// Gov qualification workspace (Phase 2). Paths are nested under /api/admin/factory/qualification, so
// mgmtSectionGate's existing '/api/admin/factory' → 'program' PREFIX row already covers them.
router.use(govQualificationRoutes);
// GV1.1 Check now: /api/admin/factory/qualification-check-now (same 'program' prefix gate).
router.use(govCheckNowRoutes);
// Gov Contracts tab (M1): its own router gated 'gov_contracts' (NOT the factory→program prefix),
// so the Interns-hub tab's data agrees with its section gate. mgmtSectionGate maps the prefix.
router.use(govSharathSectionRoutes);
router.use(govContractsRoutes);
router.use(govContractVisibilityRoutes); // hide a contract from management lists, or show it again
// Career Prep v27 (CP1.5): staff read of a student's prep, gated 'placement'; mgmtSectionGate maps the prefix.
router.use(placementRoutes);
router.use(careerDeskRoutes); // Career Prep v27 (CP11.1): the staff interview desk under /api/admin/placement/desk, gated 'placement' per route
// Communications Hub (CH1.3): events, thumbnails, going live, member announcements. Gated 'comms_hub' per route;
// mgmtSectionGate maps /api/admin/comms-hub.
router.use(commsHubRoutes);
// Admissions & Ops Command Center (AO2.1): Taiwo's workspace. Gated 'admissions_ops' per route; mgmtSectionGate maps
// /api/admin/admissions-ops.
router.use(admissionsOpsRoutes);
router.use(leadQueueRoutes); // read-only pending lead queue, gated 'lead_queue'
router.use(govProposalSourceRoutes);
// Gov Company Dossier (Dossier Phase 2a): tenant-wide library portal under /api/admin/factory/dossier/*, which
// mgmtSectionGate already maps to 'program' (its routes also self-declare requireSection('program')).
router.use(govCompanyDossierRoutes);
// Agent Factory tab (M2): its own 'agents'-gated router (NOT the '-provisioned' program prefix),
// so the Interns-hub Agents tab's data agrees with its section gate. mgmtSectionGate maps the prefix.
router.use(agentFactoryRoutes);
// Cert Prep instructor surface. Path prefix is registered in mgmtSectionGate's
// PATH_SECTION under 'program' - without that row the gate is deny-by-default
// and every scoped mgmt token 403s here while legacy admin passes.
router.use(certPrepAdminRoutes);
// Certification review queue (under /api/admin/cert-prep, already mapped to
// 'program') and the milestone-ladder recompute (/api/admin/progression, its
// own gate row). Every route carries requireAdmin.
router.use(certificationAdminRoutes);
router.use(checklistRoutes);
router.use(discordOfficeBotRoutes); // WC2.0: owner-only Discord office bot form (requireCoryAuthorized; body field botSecret is audit-redacted)
// Campus v20 (C134): the Colaberry TV playlist; requireSection('campaigns') per route, PATH_SECTION maps it to campaigns.

export default router;
