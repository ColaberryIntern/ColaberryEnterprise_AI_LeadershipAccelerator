import React, { lazy } from 'react';
import { Route, Navigate, useParams, useLocation } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import AdminLayout from '../components/Layout/AdminLayout';
const AdminChangePasswordPage = lazy(() => import('../pages/admin/AdminChangePasswordPage'));
const CareerReviewPage = lazy(() => import('../pages/admin/CareerReviewPage'));
const PlacementStudentsPage = lazy(() => import('../pages/admin/PlacementStudentsPage'));
const CareerDeskPage = lazy(() => import('../pages/admin/careerDesk/CareerDeskPage'));
const CommsHubLayout = lazy(() => import('../components/admin/commsHub/CommsHubLayout'));
const AdmissionsOpsLayout = lazy(() => import('../pages/admin/admissionsOps/AdmissionsOpsLayout'));
// Voice AI Studio console (VS3.3). Route only, no nav entry yet: the API answers 404 until VOICE_STUDIO_UI_ENABLED.
const VoiceStudioLayout = lazy(() => import('../components/admin/voiceStudio/VoiceStudioLayout'));
const PlatformOperationsLayout = lazy(() => import('../pages/admin/system/operations/PlatformOperationsLayout'));
const OperationsFleetTab = lazy(() => import('../pages/admin/system/operations/FleetTab'));
const OperationsFailuresTab = lazy(() => import('../pages/admin/system/operations/FailuresTab'));
const CommsHubTodayTab = lazy(() => import('../components/admin/commsHub/TodayTab'));
const CommsHubEventsTab = lazy(() => import('../components/admin/commsHub/EventsTab'));
const CommsHubComposeTab = lazy(() => import('../components/admin/commsHub/ComposeTab'));
const CommsHubScheduleTab = lazy(() => import('../components/admin/commsHub/ScheduleTab'));
const AdminLoginPage = lazy(() => import('../pages/admin/AdminLoginPage'));
const AdminEnterpriseClientsPage = lazy(() => import('../pages/admin/AdminEnterpriseClientsPage'));
const DiscordOfficeBotPage = lazy(() => import('../pages/admin/DiscordOfficeBotPage'));
const AdminDashboardPage = lazy(() => import('../pages/admin/AdminDashboardPage'));
const WarRoomPage = lazy(() => import('../pages/admin/WarRoomPage'));
const AdminCohortDetailPage = lazy(() => import('../pages/admin/AdminCohortDetailPage'));
const AdminLeadsPage = lazy(() => import('../pages/admin/AdminLeadsPage'));
const AdminBusinessAccountsPage = lazy(() => import('../pages/admin/AdminBusinessAccountsPage'));
const AdminBusinessAccountDetailPage = lazy(() => import('../pages/admin/AdminBusinessAccountDetailPage'));
const AdminPipelinePage = lazy(() => import('../pages/admin/AdminPipelinePage'));

const AdminImportPage = lazy(() => import('../pages/admin/AdminImportPage'));
const AdminRevenueDashboardPage = lazy(() => import('../pages/admin/AdminRevenueDashboardPage'));
// R1 - the Revenue Room. Its API lives under the already-classified
// /api/admin/commercialization prefix; only the page path is its own.
const AdminRevenueRoomPage = lazy(() => import('../pages/admin/AdminRevenueRoomPage'));
// R4 - the drill-down behind one Revenue Room card. Not in adminNav: it is reached by
// clicking a card, never from the sidebar, and a nav entry for a page that needs a
// :cardKey would link to nothing.
const AdminRevenueRoomDrilldownPage = lazy(() => import('../pages/admin/AdminRevenueRoomDrilldownPage'));
// R16 - the Revenue Flow dashboard. Its own top-level path rather than a child of
// /admin/revenue-room, because that prefix already owns a ':cardKey' param route which
// would shadow any literal sibling placed under it.

const AdminRefundsPage = lazy(() => import('../pages/admin/AdminRefundsPage'));
const AdminSettingsPage = lazy(() => import('../pages/admin/AdminSettingsPage'));
const AdminCapeSettingsPage = lazy(() => import('../pages/admin/AdminCapeSettingsPage'));
const AdminFeedControlGovernancePage = lazy(() => import('../pages/admin/AdminFeedControlGovernancePage'));
const AdminCertPrepPage = lazy(() => import('../pages/admin/certprep/AdminCertPrepPage'));
const AdminEventLedgerPage = lazy(() => import('../pages/admin/AdminEventLedgerPage'));
const AdminCampaignsPage = lazy(() => import('../pages/admin/AdminCampaignsPage'));
/*
 * The REDIRECT, not the page.
 *
 * `/admin/explorer-growth` now resolves to a component that reads the status
 * registry and decides: with the journey dark or the registry unreadable it
 * renders Explorer's page unchanged, and otherwise it forwards to the merged
 * page. It is a lazy import like its neighbours, and it imports Explorer's page
 * itself for the fallback - so the old bundle is only fetched when it is the
 * answer.
 */
const ExplorerGrowthRedirect = lazy(() => import('../pages/admin/ExplorerGrowthRedirect'));
const GrowthJourneyPage = lazy(() => import('../pages/admin/GrowthJourneyPage'));
const GrowthJourneyHandoffPage = lazy(() => import('../pages/admin/HandoffDetailPage'));
const AdminCampaignDetailPage = lazy(() => import('../pages/admin/AdminCampaignDetailPage'));
const AdminApolloPage = lazy(() => import('../pages/admin/AdminApolloPage'));
const CampaignBuilderPage = lazy(() => import('../pages/admin/CampaignBuilderPage'));
const AdminICPInsightsPage = lazy(() => import('../pages/admin/AdminICPInsightsPage'));
const AdminVisitorsPage = lazy(() => import('../pages/admin/AdminVisitorsPage'));
const PeoplePage = lazy(() => import('../pages/admin/PeoplePage'));
const PersonProfilePage = lazy(() => import('../pages/admin/PersonProfilePage'));
const AdminTrackingEstatePage = lazy(() => import('../pages/admin/AdminTrackingEstatePage'));
const AdminOpportunitiesPage = lazy(() => import('../pages/admin/AdminOpportunitiesPage'));
const AdminAcceleratorPage = lazy(() => import('../pages/admin/AdminAcceleratorPage'));
const AdminAcceleratorSessionTimelinePage = lazy(() => import('../pages/admin/AdminAcceleratorSessionTimelinePage'));
const AdminStudentSuccessSnapshotPage = lazy(() => import('../pages/admin/studentSuccessSnapshot/AdminStudentSuccessSnapshotPage'));
const AdminCommunityRolesPage = lazy(() => import('../pages/admin/AdminCommunityRolesPage'));
const AdminStudentStoryPage = lazy(() => import('../pages/admin/AdminStudentStoryPage'));
const AdminKnowledgeOpsPage = lazy(() => import('../pages/admin/AdminKnowledgeOpsPage'));
const AdminOrchestrationPage = lazy(() => import('../pages/admin/AdminOrchestrationPage'));
const LeadQueuePage = lazy(() => import('../pages/admin/LeadQueuePage'));
const OrchestrationHealthPage = lazy(() => import('../pages/admin/OrchestrationHealthPage'));
const WorkforceOSPage = lazy(() => import('../pages/admin/workforce/WorkforceOSPage'));
// AF2.1 - the landing a domain owner sees after bridging in from the portal.
const AdminMyDomainPage = lazy(() => import('../pages/admin/AdminMyDomainPage'));
const AdminBuilderPathPage = lazy(() => import('../pages/admin/AdminBuilderPathPage'));
const AdminAllDomainsPage = lazy(() => import('../pages/admin/AdminAllDomainsPage'));
// AF4.2 - file a change request, and (for an admin) decide one.
const AdminChangeRequestsPage = lazy(() => import('../pages/admin/AdminChangeRequestsPage'));
const AgentDashboardPage = lazy(() => import('../pages/admin/AgentDashboardPage'));
// Maya's go-live console and her outbound queue were two standalone pages for a few hours on
// 2026-11-15, then folded into the agent workspace, which already had an enable control, a
// Tools & access tab and an email queue. Ali: "I'm curious as to why you didn't integrate into
// the current agent system". These two URLs still resolve, as redirects, because they were
// pasted and bookmarked while they existed and a dead admin link reads as a deleted feature.
const AdminMayaLegacyRedirect = lazy(() => import('../pages/admin/AdminMayaLegacyRedirect'));
const AdminToolRequestReviewPage = lazy(() => import('../pages/admin/AdminToolRequestReviewPage'));
const AdminCapabilityBoardPage = lazy(() => import('../pages/admin/AdminCapabilityBoardPage'));
const AdminToolsPage = lazy(() => import('../pages/admin/AdminToolsPage'));
const ApprovalRequestsPage = lazy(() => import('../pages/admin/ApprovalRequestsPage'));
const EnterpriseIntelligencePage = lazy(() => import('../pages/admin/intelligence/EnterpriseIntelligencePage'));
const IntelligenceOSPage = lazy(() => import('../pages/admin/intelligence/IntelligenceOSPage'));
const IntelligenceDiscoveryPage = lazy(() => import('../pages/admin/intelligence/IntelligenceDiscoveryPage'));
const IntelligenceSettingsPage = lazy(() => import('../pages/admin/intelligence/IntelligenceSettingsPage'));
const MissedOpportunitiesPage = lazy(() => import('../pages/admin/MissedOpportunitiesPage'));
const AgentOrphansPage = lazy(() => import('../pages/admin/AgentOrphansPage'));
const MarketingShell = lazy(() => import('../pages/admin/marketing/MarketingShell'));
const AdminMarketingOverviewPage = lazy(() => import('../pages/admin/marketing/AdminMarketingOverviewPage'));
const AdminMarketingPerformancePage = lazy(() => import('../pages/admin/marketing/AdminMarketingPerformancePage'));
const AdminBrandsPage = lazy(() => import('../pages/admin/marketing/AdminBrandsPage'));
const AdminBrandEnginePage = lazy(() => import('../pages/admin/marketing/brandEngine/AdminBrandEnginePage'));
const AdminBrandProducerPage = lazy(() => import('../pages/admin/marketing/brandEngine/AdminBrandProducerPage'));
const AdminMediaLibraryPage = lazy(() => import('../pages/admin/marketing/library/AdminMediaLibraryPage'));
const AdminMarketingCalendarPage = lazy(() => import('../pages/admin/marketing/AdminMarketingCalendarPage'));
const AdminContentComposerPage = lazy(() => import('../pages/admin/marketing/composer/AdminContentComposerPage'));
const AdminContentQueuePage = lazy(() => import('../pages/admin/marketing/AdminContentQueuePage'));
const AdminPublishingQueuePage = lazy(() => import('../pages/admin/marketing/AdminPublishingQueuePage'));
const AdminLandingPagesPage = lazy(() => import('../pages/admin/marketing/AdminLandingPagesPage'));
const AdminAdSpendPage = lazy(() => import('../pages/admin/marketing/adSpend/AdminAdSpendPage'));
const AdminOpenHouseAttendeesPage = lazy(() => import('../pages/admin/marketing/AdminOpenHouseAttendeesPage'));
const AdminCommunicationsPage = lazy(() => import('../pages/admin/AdminCommunicationsPage'));
const AdminTicketBoardPage = lazy(() => import('../pages/admin/AdminTicketBoardPage'));
const AgentDetailPage = lazy(() => import('../pages/admin/AgentDetailPage'));
const GovernanceCommandCenter = lazy(() => import('../pages/admin/GovernanceCommandCenter'));
const AdminGovernancePolicyPage = lazy(() => import('../pages/admin/AdminGovernancePolicyPage'));
const AdminProjectOverview = lazy(() => import('../pages/admin/AdminProjectOverview'));
const AdminCaseStudiesPage = lazy(() => import('../pages/admin/AdminCaseStudiesPage'));
const AdminInternshipPage = lazy(() => import('../pages/admin/AdminInternshipPage'));
const AdminGovContractCockpitPage = lazy(() => import('../pages/admin/AdminGovContractCockpitPage'));
const AdminAgentDomainPage = lazy(() => import('../pages/admin/AdminAgentDomainPage'));
const AdminInternArtifactPage = lazy(() => import('../pages/admin/AdminInternArtifactPage'));
const AdminInternVideoPage = lazy(() => import('../pages/admin/AdminInternVideoPage'));
const AdminFactoryCommandCenterPage = lazy(() => import('../pages/admin/AdminFactoryCommandCenterPage'));
const AdminGovOpportunitiesPage = lazy(() => import('../pages/admin/AdminGovOpportunitiesPage'));
const AdminGovQualificationPage = lazy(() => import('../pages/admin/AdminGovQualificationPage'));
const AdminGovServicesPage = lazy(() => import('../pages/admin/AdminGovServicesPage'));
// What we SELL (price list), as against what we CAN DO (Our Services, the line above). Its own page
// because the two answer different questions and because AdminGovServicesPage is already near the
// 500-line ceiling.
const AdminOfferCatalogPage = lazy(() => import('../pages/admin/AdminOfferCatalogPage'));
const AdminGovSectionPage = lazy(() => import('../pages/admin/AdminGovSectionPage')); // GV2.2
const AdminCaseStudyDetailPage = lazy(() => import('../pages/admin/AdminCaseStudyDetailPage'));
const InboxCOSPage = lazy(() => import('../pages/admin/inbox/InboxCOSPage'));
const ContentQueuePage = lazy(() => import('../pages/admin/ContentQueuePage'));
const AdminSourcesPage = lazy(() => import('../pages/admin/AdminSourcesPage'));
const AdminGeneratorPage = lazy(() => import('../pages/admin/AdminGeneratorPage'));
const AdminIngestLogsPage = lazy(() => import('../pages/admin/AdminIngestLogsPage'));
const AdminWorkLedgerHealthPage = lazy(() => import('../pages/admin/AdminWorkLedgerHealthPage'));
const AdminExecutiveNarrativePage = lazy(() => import('../pages/admin/AdminExecutiveNarrativePage'));
const AdminRoutingRulesPage = lazy(() => import('../pages/admin/AdminRoutingRulesPage'));
const AdminAutonomousPage = lazy(() => import('../pages/admin/AdminAutonomousPage'));
const AdminAutomationPage = lazy(() => import('../pages/admin/AdminAutomationPage'));
const AdminReportsPage = lazy(() => import('../pages/admin/AdminReportsPage'));
const CEOCommandCenter = lazy(() => import('../pages/admin/CEOCommandCenter'));
const AdminFunnelPage = lazy(() => import('../pages/admin/AdminFunnelPage'));
const CbSystemCommand = lazy(() => import('../pages/admin/CbSystemCommand'));
const AdminTrustCenterPage = lazy(() => import('../pages/admin/AdminTrustCenterPage'));
import lifecycleRoutes from './lifecycleRoutes';
import { admissionsOpsChildRoutes } from '../pages/admin/admissionsOps/admissionsOpsRoutes';
import { voiceStudioChildRoutes } from '../components/admin/voiceStudio/voiceStudioRoutes';
const AdminPortalEnterPage = lazy(() => import('../pages/admin/AdminPortalEnterPage'));
// D4 (P4-01) Colaberry Live. Both render outside AdminLayout; see the routes below.
const StudioIndexPage = lazy(() => import('../pages/admin/live/StudioIndexPage'));
// WL4.3: the class workspace owns this route; the Studio setup form is its Setup tab.
const StudioWorkspacePage = lazy(() => import('../pages/admin/live/workspace/StudioWorkspacePage'));
// Refactored AI Delivery OS (Gates 10-11). Both surfaces sit under /admin for now because
// no authentication path resolves a PlatformIdentity yet, so a client reviewer cannot log
// in — see docs/architecture/refactored-delivery-os/CLIENT_IDENTITY_ANSWER.md. Serving the
// client room from a staff-authenticated route makes it reviewable by staff WITHOUT
// implying an external client can reach it.
/**
 * /admin/leads/:id -> the 360 profile for that lead.
 *
 * `replace` so Back returns to wherever the reader came from rather than
 * bouncing them through the retired URL again.
 */
function LeadDetailRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/admin/people/${encodeURIComponent(`lead:${id}`)}`} replace />;
}

/**
 * Redirect that CARRIES THE QUERY STRING.
 *
 * A bare `<Navigate to="/new/path" />` drops `?a=b`, which is fine for a page that takes no
 * parameters and silently destructive for one that does. `/admin/brands` is the second kind:
 * LinkedIn's OAuth callback returns the browser to it with `?linkedin=connected&brand=…`, and
 * a redirect that ate those would connect the account and then show the operator a page with
 * nothing on it to say so.
 */
export function RedirectKeepingQuery({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

const adminRoutes = (
  <>
    <Route path="/admin" element={<Navigate to="/admin/login" replace />} />
    <Route path="/admin/login" element={<AdminLoginPage />} />
    <Route element={<ProtectedRoute />}>
      {/* Staff → own student portal ("AI Training"): mints a full-access portal
          token, redirects to /portal/today. Sits outside AdminLayout, like the
          portal's mirror-image /portal/mgmt-enter sits outside PortalLayout. */}
      <Route path="/admin/ai-training-enter" element={<AdminPortalEnterPage />} />
      {/* The Client Review Room renders OUTSIDE AdminLayout, deliberately.
          Wrapping a client-facing surface in the operations sidebar (Revenue, Lead
          Ingestion, Campaigns, Intelligence) contradicts the one thing Gate 10 exists
          to guarantee: a client sees a different, narrower world than an operator.
          It is not a leak while the route is staff-only and no client can authenticate,
          but it makes the eventual mistake easy — the day someone shares this URL the
          projection layer would be doing its job while the chrome advertised the lead
          pipeline. Found by deploying to dev and LOOKING; CI cannot see this.
          Staff auth is retained via ProtectedRoute. */}
      {/* D4 (P4-01) Colaberry Live Studio setup renders OUTSIDE AdminLayout, like
          /admin/ai-training-enter above, and is reached from a nav entry marked newTab.

          Two reasons, and the second is the one that makes it a requirement rather than a
          preference. First, this is show-running tooling: an operator setting up a class should
          not lose their place in the admin app, and the live surfaces should not inherit the
          portal shell's persistent mini-player and navigation. Second, a new tab is a COLD
          RENDER - it carries no in-app state at all - so every one of these screens reads
          everything it shows from the URL and one request. That is enforced by a test rather
          than left as an intention.

          The index exists because a nav entry is a fixed string and cannot carry a session id. */}
      <Route path="/admin/live/studio" element={<StudioIndexPage />} />
      <Route path="/admin/live/studio/:sessionId" element={<StudioWorkspacePage />} />
      <Route element={<AdminLayout />}>
        <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
        <Route path="/admin/people" element={<PeoplePage />} />
        {/* `:ref` rather than `:email`: admin surfaces link with whatever identifier
            their rows carry, and most carry a lead id and no address. The segment
            accepts an email, `lead:123` or `enrollment:<uuid>`, all resolved
            server-side. Existing /admin/people/<email> links are unchanged. */}
        <Route path="/admin/people/:ref" element={<PersonProfilePage />} />
        {/* Portfolio review. INSIDE ProtectedRoute and AdminLayout: it first shipped
            beside /admin/login, outside the auth guard entirely, so the page was
            publicly loadable (the API still 401d, so no data leaked, but the surface
            was reachable). Found by Ali opening it and seeing no admin chrome — the
            missing sidebar was the visible symptom of the missing guard. */}
        <Route path="/admin/career-review" element={<CareerReviewPage />} />
        <Route path="/admin/placement/students" element={<PlacementStudentsPage />} />
        <Route path="/admin/placement/queue" element={<CareerDeskPage />} />
        <Route path="/admin/placement/inboxes" element={<CareerDeskPage />} />
        <Route path="/admin/placement/bookings" element={<CareerDeskPage />} />
        <Route path="/admin/placement/fees" element={<CareerDeskPage />} />
        {/* Platform Operations: layout plus child routes (like Comms Hub) so a refresh keeps the tab. Of seven
            designed tabs, Fleet and Failures (read-only) are built; the strip greys the rest rather than linking
            to empty screens. Section is 'system', derived from the NavLink in adminNav.ts. */}
        <Route path="/admin/system/operations" element={<PlatformOperationsLayout />}>
          <Route index element={<OperationsFleetTab />} />
          <Route path="failures" element={<OperationsFailuresTab />} />
        </Route>
        {/* Admissions & Ops (AO1.4): one layout route; the 16 screens are child routes from their own module. */}
        <Route path="/admin/admissions-ops" element={<AdmissionsOpsLayout />}>{admissionsOpsChildRoutes()}</Route>
        {/* Communications Hub (CH1.3): one route, four tabs as child routes so a refresh keeps the tab. */}
        <Route path="/admin/comms-hub" element={<CommsHubLayout />}>
          <Route index element={<CommsHubTodayTab />} />
          <Route path="events" element={<CommsHubEventsTab />} />
          <Route path="compose" element={<CommsHubComposeTab />} />
          <Route path="schedule" element={<CommsHubScheduleTab />} />
        </Route>
        <Route path="/admin/voice-studio" element={<VoiceStudioLayout />}>{voiceStudioChildRoutes()}</Route>
        {/* Account self-service: reachable by every admin identity regardless
            of section scope (see UNIVERSAL_ADMIN_PATHS in adminNav.ts). */}
        <Route path="/admin/change-password" element={<AdminChangePasswordPage />} />
        {/* War Room stays. It was redirected into the Command Center on 2026-09-06 and
            that was wrong: War Room composes six sources (admin stats, revenue
            dashboard, live metrics, alerts, feed, visitor stats) and the Command
            Center had absorbed two of them. Redirecting a richer page into a
            thinner one loses working tooling, and "only owner and admin hold
            war_room" was an argument about who is affected, not about what is
            lost. The redirect is reverted until the Command Center actually
            covers what this page does. */}
        <Route path="/admin/war-room" element={<WarRoomPage />} />
        <Route path="/admin/cohorts/:id" element={<AdminCohortDetailPage />} />
        <Route path="/admin/pipeline" element={<AdminPipelinePage />} />
        <Route path="/admin/leads" element={<AdminLeadsPage />} />
        {/* W32: Enterprise clients, from Book a demo pilot to signed. */}
        <Route path="/admin/enterprise-clients" element={<AdminEnterpriseClientsPage />} />
        <Route path="/admin/enterprise-clients/:id" element={<AdminEnterpriseClientsPage />} />
        {/* WC2.0: owner-only Discord office bot form (the page itself shows nothing to anyone else; the API is requireCoryAuthorized). */}
        <Route path="/admin/discord-office-bot" element={<DiscordOfficeBotPage />} />
        {/* Business accounts: the staff-side view of `organizations`. Detail is
            declared after the list so "/admin/business-accounts" is not eaten
            by the ":id" segment. */}
        <Route path="/admin/business-accounts" element={<AdminBusinessAccountsPage />} />
        <Route path="/admin/business-accounts/:id" element={<AdminBusinessAccountDetailPage />} />
        {/* RETIRED 2026-09-10. The 360 profile is a superset of this page --
            parity checked field by field: all 18 of its fields are among the
            360's 94, and the shared write components (pipeline, status/notes,
            strategy prep) are the SAME components, so there is no second write
            path left to drift.

            Redirected rather than deleted: the brief forbids removing route
            files in the first release, and every bookmark, email link and
            external reference to /admin/leads/:id must keep working. The page
            component still exists on disk and can be re-routed in one line. */}
        <Route path="/admin/leads/:id" element={<LeadDetailRedirect />} />
        <Route path="/admin/visitors" element={<AdminVisitorsPage />} />
        {/* Estate map: which sites report to which brand, read live. */}
        <Route path="/admin/tracking-estate" element={<AdminTrackingEstatePage />} />
        <Route path="/admin/funnel" element={<AdminFunnelPage />} />
        <Route path="/admin/opportunities" element={<AdminOpportunitiesPage />} />
        <Route path="/admin/campaigns" element={<AdminCampaignsPage />} />
        <Route path="/admin/explorer-growth" element={<ExplorerGrowthRedirect />} />
        <Route path="/admin/growth-journey/handoffs/:id" element={<GrowthJourneyHandoffPage />} />
        <Route path="/admin/growth-journey" element={<GrowthJourneyPage />} />
        <Route path="/admin/campaigns/build-cold" element={<CampaignBuilderPage />} />
        <Route path="/admin/campaigns/:id" element={<AdminCampaignDetailPage />} />
        <Route path="/admin/apollo" element={<AdminApolloPage />} />
        <Route path="/admin/sequences" element={<Navigate to="/admin/campaigns" replace />} />
        <Route path="/admin/import" element={<AdminImportPage />} />
        <Route path="/admin/revenue" element={<AdminRevenueDashboardPage />} />
        {/*
          R13 — one revenue surface. The Commercialization board's tiles are cards on the
          Revenue Room now. This redirects rather than 404s because the old path is in
          bookmarks, in Basecamp comments and in a year of session logs, and a dead link
          teaches a reader the page was deleted when it was merged.
        */}
        <Route
          path="/admin/commercialization"
          element={<Navigate to="/admin/revenue-room" replace />}
        />
        <Route path="/admin/revenue-room" element={<AdminRevenueRoomPage />} />
        {/* R16 - the Revenue Flow dashboard moved INTO the Revenue Room. Kept as a redirect so
            any link anyone saved while it was its own page still resolves. */}
        <Route path="/admin/revenue-flow" element={<Navigate to="/admin/revenue-room" replace />} />
        <Route path="/admin/revenue-room/:cardKey" element={<AdminRevenueRoomDrilldownPage />} />
        <Route path="/admin/refunds" element={<AdminRefundsPage />} />
        <Route path="/admin/settings" element={<AdminSettingsPage />} />
        <Route path="/admin/cape-settings" element={<AdminCapeSettingsPage />} />
        <Route path="/admin/feed-control-governance" element={<AdminFeedControlGovernancePage />} />
        <Route path="/admin/cert-prep" element={<AdminCertPrepPage />} />
        <Route path="/admin/insights" element={<AdminICPInsightsPage />} />
        <Route path="/admin/events" element={<AdminEventLedgerPage />} />
        <Route path="/admin/accelerator" element={<AdminAcceleratorPage />} />
        <Route path="/admin/accelerator/sessions/:sessionId/timeline" element={<AdminAcceleratorSessionTimelinePage />} />
        <Route path="/admin/accelerator/enrollments/:id/success-snapshot" element={<AdminStudentSuccessSnapshotPage />} />
        <Route path="/admin/community-roles" element={<AdminCommunityRolesPage />} />
        <Route path="/admin/students" element={<AdminStudentStoryPage />} />
        <Route path="/admin/knowledge-ops" element={<AdminKnowledgeOpsPage />} />
        <Route path="/admin/orchestration" element={<AdminOrchestrationPage />} />
        {/* Read-only health view on its own path, so it can carry its own section.
            See OrchestrationHealthPage for why this is not a deep link to ?tab=health. */}
        <Route path="/admin/orchestration-health" element={<OrchestrationHealthPage />} />
        <Route path="/admin/lead-queue" element={<LeadQueuePage />} />
        {/* Operations Center is merged into AI Organization (Mission Control is its home). */}
        <Route path="/admin/ops-center" element={<Navigate to="/admin/workforce" replace />} />
        <Route path="/admin/workforce" element={<WorkforceOSPage />} />
        {/*
          AF12.1. The one nav entry that replaced four. Ali asked for My Domain, Change
          Requests, Tool Requests and the Capability Board to leave the left navigation and
          live inside the agent dashboard. Taken to zero entries it would have stranded the
          seven builders: the Agents sub-list sits on section `agents`, which no builder role
          carries. This carries `dashboard`, which every mgmt role holds, and the four pages
          below keep their routes so existing bookmarks and deep links still work.
        */}
        <Route path="/admin/agent-dashboard" element={<AgentDashboardPage />} />
        <Route path="/admin/my-domain" element={<AdminMyDomainPage />} />
        {/* The owner-facing board: where all seven builders are, and what is
            waiting on Ali. Its API is requireAdmin, not a section, because it returns
            all ten domains by design. */}
        <Route path="/admin/builder-path" element={<AdminBuilderPathPage />} />
        {/* AF4.2. Everyone who can open it may file and see their own; the decision queue
            renders only when the admin-only API returns it, so the page cannot drift out of
            agreement with `requireAdmin` the way a client-side role check would. */}
        <Route path="/admin/change-requests" element={<AdminChangeRequestsPage />} />
        {/* AF11.3. Its own page, not more rows on the queue above: a tool grant is the moment
            an agent stops observing and starts acting, and the six field groups plus the
            duplicate candidates do not fit in a list row. Admin-only at the API, so a
            non-admin sees "not for you" rather than a failure. */}
        <Route path="/admin/tool-requests" element={<AdminToolRequestReviewPage />} />
        {/* AF11.10. Where every capability is, and who is holding it up. */}
        <Route path="/admin/capability-board" element={<AdminCapabilityBoardPage />} />
        {/* Both now land on her agent workspace. `/admin/outbound-approvals` carries the tab
            through, so the old link still reaches the screen it named rather than Overview. */}
        <Route path="/admin/maya" element={<AdminMayaLegacyRedirect />} />
        <Route path="/admin/outbound-approvals" element={<AdminMayaLegacyRedirect tab="outbound" />} />
        {/* The programme-wide counterpart to My Domain. Same data source as the
            agent-domain routes, gated on 'program'; My Domain stays scoped by
            ownership and must not be widened to cover this. */}
        <Route path="/admin/all-domains" element={<AdminAllDomainsPage />} />
        {/* Reese manager-growth mission, Phase 3 (T09/T10) — fleet-wide
            read-only effective-access resolver + tool catalog. */}
        <Route path="/admin/tools" element={<AdminToolsPage />} />
        {/* Real-enforcement scoping, Phase 1 (2026-09-20) — the first real UI
            for the already-real approval-requests backend routes. */}
        <Route path="/admin/approval-requests" element={<ApprovalRequestsPage />} />
        <Route path="/admin/brain" element={<EnterpriseIntelligencePage />} />
        <Route path="/admin/ai-settings" element={<Navigate to="/admin/intelligence" replace />} />
        <Route path="/admin/intelligence" element={<IntelligenceOSPage />} />
        <Route path="/admin/missed-opportunities" element={<MissedOpportunitiesPage />} />
        <Route path="/admin/intelligence/discovery" element={<IntelligenceDiscoveryPage />} />
        <Route path="/admin/intelligence/settings" element={<IntelligenceSettingsPage />} />
        <Route path="/admin/agent-orphans" element={<AgentOrphansPage />} />
        <Route path="/admin/communications" element={<AdminCommunicationsPage />} />
        {/* Every marketing page sits inside one frame that holds the chosen brand, the way
            Loomly scopes every screen to a calendar. A layout route rather than a component
            each page renders, so a new marketing page inherits the frame by being routed
            here instead of by remembering to include it. */}
        <Route element={<MarketingShell />}>
          <Route path="/admin/marketing" element={<AdminMarketingOverviewPage />} />
          <Route path="/admin/marketing/performance" element={<AdminMarketingPerformancePage />} />
          {/* Brands is a marketing surface and now lives under the marketing prefix with its
              siblings. `/admin/brands` stays as a redirect rather than a deletion: it is in
              bookmarks, it is where the LinkedIn OAuth callback returns the browser, and the
              redirect preserves that callback's query string. */}
          <Route path="/admin/marketing/brands" element={<AdminBrandsPage />} />
          {/* Brand engine approval page (BE2.2): phone first, ?brand=<id>. Its API answers 404 until the engine is switched on. */}
          <Route path="/admin/marketing/brand-engine" element={<AdminBrandEnginePage />} />
          {/* Producer page (BE6.2): the brand's released video briefs and master upload. Same brands section as above. */}
          <Route path="/admin/marketing/brand-engine/producer" element={<AdminBrandProducerPage />} />
          {/* Campaign 360 (spec section 4). Deliberately the SAME component as /admin/campaigns/:id -
              the detail page already carries the tabs the spec describes, and a second page would
              be the duplicate destination the spec forbids. The marketing path exists so the IA
              in the spec resolves; the canonical page is unchanged. */}
          <Route path="/admin/marketing/campaigns/:id" element={<AdminCampaignDetailPage />} />
          <Route path="/admin/marketing/calendar" element={<AdminMarketingCalendarPage />} />
          {/* Marketing composer (spec 8.1). Inherits section `campaigns` from /admin/marketing by
              longest prefix; the API side maps /api/admin/content the same way. */}
          <Route path="/admin/marketing/composer" element={<AdminContentComposerPage />} />
          <Route path="/admin/marketing/composer/:id" element={<AdminContentComposerPage />} />
          {/* The two queues the needs-attention signals link to (T015). Same section by prefix. */}
          <Route path="/admin/marketing/content" element={<AdminContentQueuePage />} />
          <Route path="/admin/marketing/publishing" element={<AdminPublishingQueuePage />} />
          {/* Landing page authoring: brief -> page -> preview -> publish at /p/:brand/:slug.
              Inside the marketing shell so it reads the brand from the bar rather than asking
              again, and inside /admin/marketing so it inherits section `campaigns` by prefix -
              the API side maps /api/admin/landing-pages the same way. */}
          <Route path="/admin/marketing/landing-pages" element={<AdminLandingPagesPage />} />
          {/* Ad spend ledger: typed, imported, or synced from Meta. Feeds the profitability card on
              Performance. Section `campaigns` by prefix, matching /api/admin/marketing/ad-spend. */}
          <Route path="/admin/marketing/ad-spend" element={<AdminAdSpendPage />} />
          {/* Open House signups: BOTH rosters on one screen. The portal Events page counts
              Eventbrite's attendees from CCPP; our own landing page writes to Postgres. On
              2026-11-11 that was 7 and 6 with zero overlap - thirteen people, and no screen
              showed more than seven. Section `campaigns` by prefix, matching
              /api/admin/marketing/open-house/attendees. */}
          <Route path="/admin/marketing/open-house-attendees" element={<AdminOpenHouseAttendeesPage />} />
          {/* The media library (LIB-2/LIB-3): every file and link this brand can post. Inside the
              same brand-scoped group as the rest of Marketing, because an asset belongs to one
              brand and the switcher above is what selects it. Placed AFTER open-house-attendees
              so it does not sit between that route and the comment explaining it. */}
          <Route path="/admin/marketing/library" element={<AdminMediaLibraryPage />} />
        </Route>
        <Route path="/admin/brands" element={<RedirectKeepingQuery to="/admin/marketing/brands" />} />
        <Route path="/admin/tickets" element={<AdminTicketBoardPage />} />
        <Route path="/admin/agents/:id" element={<AgentDetailPage />} />
        <Route path="/admin/governance" element={<GovernanceCommandCenter />} />
        <Route path="/admin/governance-policy" element={<AdminGovernancePolicyPage />} />
        <Route path="/admin/projects" element={<AdminProjectOverview />} />
        {/* Case Studies: the review desk for the publishable projection of a
            Project. The LIST is declared before the ":id" detail route.
            Under react-router v6 that ordering is a READABILITY convention, not
            a correctness requirement: v6 ranks by specificity, so a literal
            "/admin/case-studies/new" beats ":id" whichever order they appear in
            (probe-verified against 6.28.1). An earlier version of this comment
            claimed the literal would "resolve as an id" — that is v5 behaviour
            and is wrong here. Kept in this order anyway so the file reads the
            same way as the business-account pair above. */}
        <Route path="/admin/case-studies" element={<AdminCaseStudiesPage />} />
        <Route path="/admin/internship" element={<AdminInternshipPage />} />
        <Route path="/admin/internship/gov-contract/:projectId" element={<AdminGovContractCockpitPage />} />
        <Route path="/admin/internship/agent/:domainKey" element={<AdminAgentDomainPage />} />
        <Route path="/admin/internship/artifact/:id" element={<AdminInternArtifactPage />} />
        <Route path="/admin/internship/video/:id" element={<AdminInternVideoPage />} />
        <Route path="/admin/factory" element={<AdminFactoryCommandCenterPage />} />
        <Route path="/admin/gov-opportunities" element={<AdminGovOpportunitiesPage />} />
        <Route path="/admin/gov-qualification" element={<AdminGovQualificationPage />} />
        <Route path="/admin/gov-services" element={<AdminGovServicesPage />} />
        <Route path="/admin/offer-catalog" element={<AdminOfferCatalogPage />} />
        <Route path="/admin/my-gov-contracts" element={<AdminGovSectionPage />} />
        {/* Gov Dossier moved onto Our Services (16 Nov 2026); old links land on its section there. */}
        <Route path="/admin/gov-dossier" element={<Navigate to="/admin/gov-services#dossier" replace />} />
        <Route path="/admin/case-studies/:id" element={<AdminCaseStudyDetailPage />} />
        <Route path="/admin/inbox" element={<InboxCOSPage />} />
        <Route path="/admin/content-queue" element={<ContentQueuePage />} />
        <Route path="/admin/sources" element={<AdminSourcesPage />} />
        <Route path="/admin/generator/:sourceSlug/:entrySlug" element={<AdminGeneratorPage />} />
        <Route path="/admin/ingest-logs" element={<AdminIngestLogsPage />} />
        <Route path="/admin/work-ledger-health" element={<AdminWorkLedgerHealthPage />} />
        <Route path="/admin/executive-narrative" element={<AdminExecutiveNarrativePage />} />
        <Route path="/admin/routing-rules" element={<AdminRoutingRulesPage />} />
        <Route path="/admin/autonomous" element={<AdminAutonomousPage />} />
        <Route path="/admin/automation" element={<AdminAutomationPage />} />
        <Route path="/admin/reports" element={<AdminReportsPage />} />
        <Route path="/admin/ceo" element={<CEOCommandCenter />} />
        <Route path="/admin/cb-system" element={<CbSystemCommand />} />
        {/* Old "Run My Day" port retired — it duplicated the advisor's /my-day.
            Redirect the old URL to the CB System Command dashboard. */}
        <Route path="/admin/ops" element={<Navigate to="/admin/cb-system" replace />} />
        <Route path="/admin/trust" element={<AdminTrustCenterPage />} />
        {/* Project lifecycle. Ships dark behind ENABLE_PROJECT_LIFECYCLE; the page renders the
            disabled answer explicitly rather than an empty state. */}
        {lifecycleRoutes}
      </Route>
    </Route>
  </>
);

export default adminRoutes;
