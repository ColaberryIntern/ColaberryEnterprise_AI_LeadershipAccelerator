import React, { lazy } from 'react';
import { Route, Navigate, useLocation } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import AdminLayout from '../components/Layout/AdminLayout';
const AdminChangePasswordPage = lazy(() => import('../pages/admin/AdminChangePasswordPage'));
const CareerReviewPage = lazy(() => import('../pages/admin/CareerReviewPage'));
const PlacementStudentsPage = lazy(() => import('../pages/admin/PlacementStudentsPage'));
const CareerDeskPage = lazy(() => import('../pages/admin/careerDesk/CareerDeskPage'));
const AdmissionsOpsLayout = lazy(() => import('../pages/admin/admissionsOps/AdmissionsOpsLayout'));
const PlatformOperationsLayout = lazy(() => import('../pages/admin/system/operations/PlatformOperationsLayout'));
const OperationsFleetTab = lazy(() => import('../pages/admin/system/operations/FleetTab'));
const OperationsFailuresTab = lazy(() => import('../pages/admin/system/operations/FailuresTab'));
const AdminLoginPage = lazy(() => import('../pages/admin/AdminLoginPage'));
const DiscordOfficeBotPage = lazy(() => import('../pages/admin/DiscordOfficeBotPage'));
const AdminCohortDetailPage = lazy(() => import('../pages/admin/AdminCohortDetailPage'));
const AdminBusinessAccountsPage = lazy(() => import('../pages/admin/AdminBusinessAccountsPage'));
const AdminBusinessAccountDetailPage = lazy(() => import('../pages/admin/AdminBusinessAccountDetailPage'));

const AdminSettingsPage = lazy(() => import('../pages/admin/AdminSettingsPage'));
const AdminCapeSettingsPage = lazy(() => import('../pages/admin/AdminCapeSettingsPage'));
const AdminFeedControlGovernancePage = lazy(() => import('../pages/admin/AdminFeedControlGovernancePage'));
const AdminCertPrepPage = lazy(() => import('../pages/admin/certprep/AdminCertPrepPage'));
const AdminEventLedgerPage = lazy(() => import('../pages/admin/AdminEventLedgerPage'));
const AdminICPInsightsPage = lazy(() => import('../pages/admin/AdminICPInsightsPage'));
const PeoplePage = lazy(() => import('../pages/admin/PeoplePage'));
const PersonProfilePage = lazy(() => import('../pages/admin/PersonProfilePage'));
const AdminAcceleratorPage = lazy(() => import('../pages/admin/AdminAcceleratorPage'));
const AdminAcceleratorSessionTimelinePage = lazy(() => import('../pages/admin/AdminAcceleratorSessionTimelinePage'));
const AdminStudentSuccessSnapshotPage = lazy(() => import('../pages/admin/studentSuccessSnapshot/AdminStudentSuccessSnapshotPage'));
const AdminCommunityRolesPage = lazy(() => import('../pages/admin/AdminCommunityRolesPage'));
const AdminStudentStoryPage = lazy(() => import('../pages/admin/AdminStudentStoryPage'));
const AdminKnowledgeOpsPage = lazy(() => import('../pages/admin/AdminKnowledgeOpsPage'));
const AdminOrchestrationPage = lazy(() => import('../pages/admin/AdminOrchestrationPage'));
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
const AgentOrphansPage = lazy(() => import('../pages/admin/AgentOrphansPage'));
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
const AdminGovQualificationPage = lazy(() => import('../pages/admin/AdminGovQualificationPage'));
// What we SELL (price list), as against what we CAN DO (Our Services, the line above). Its own page
// because the two answer different questions and because AdminGovServicesPage is already near the
// 500-line ceiling.
const AdminOfferCatalogPage = lazy(() => import('../pages/admin/AdminOfferCatalogPage'));
const AdminCaseStudyDetailPage = lazy(() => import('../pages/admin/AdminCaseStudyDetailPage'));
const AdminGeneratorPage = lazy(() => import('../pages/admin/AdminGeneratorPage'));
const AdminWorkLedgerHealthPage = lazy(() => import('../pages/admin/AdminWorkLedgerHealthPage'));
const AdminAutomationPage = lazy(() => import('../pages/admin/AdminAutomationPage'));
const AdminReportsPage = lazy(() => import('../pages/admin/AdminReportsPage'));
const CbSystemCommand = lazy(() => import('../pages/admin/CbSystemCommand'));
import lifecycleRoutes from './lifecycleRoutes';
import { revenueChildRoutes } from './revenueRoutes';
import { homeHubRoutes } from './hubRoutes/home';
import { growHubRoutes } from './hubRoutes/grow';
import { admissionsOpsChildRoutes } from '../pages/admin/admissionsOps/admissionsOpsRoutes';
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
        {/* AN2.2: Home and the framed Grow hubs (Marketing, Communications, Gov Contracts) live in routes/hubRoutes/, each
            wrapped in its hub frame. routes/__tests__/adminRouteTable.test.tsx pins every path to its page and guards. */}
        {homeHubRoutes()}
        {growHubRoutes()}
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
        {/* Account self-service: reachable by every admin identity regardless
            of section scope (see UNIVERSAL_ADMIN_PATHS in adminNav.ts). */}
        <Route path="/admin/change-password" element={<AdminChangePasswordPage />} />
        <Route path="/admin/cohorts/:id" element={<AdminCohortDetailPage />} />
        {/* RV1.1: the Revenue group's routes live in routes/revenueRoutes.tsx (this file was at the ceiling). */}
        {revenueChildRoutes()}
        {/* WC2.0: owner-only Discord office bot form (the page itself shows nothing to anyone else; the API is requireCoryAuthorized). */}
        <Route path="/admin/discord-office-bot" element={<DiscordOfficeBotPage />} />
        {/* Business accounts: the staff-side view of `organizations`. Detail is
            declared after the list so "/admin/business-accounts" is not eaten
            by the ":id" segment. */}
        <Route path="/admin/business-accounts" element={<AdminBusinessAccountsPage />} />
        <Route path="/admin/business-accounts/:id" element={<AdminBusinessAccountDetailPage />} />
        <Route path="/admin/sequences" element={<Navigate to="/admin/campaigns" replace />} />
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
        {/* Two read-only views, each on its own path so it can carry its own section (see OrchestrationHealthPage). */}
        <Route path="/admin/orchestration-health" element={<OrchestrationHealthPage />} />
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
        <Route path="/admin/intelligence/discovery" element={<IntelligenceDiscoveryPage />} />
        <Route path="/admin/intelligence/settings" element={<IntelligenceSettingsPage />} />
        <Route path="/admin/agent-orphans" element={<AgentOrphansPage />} />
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
        <Route path="/admin/gov-qualification" element={<AdminGovQualificationPage />} />
        <Route path="/admin/offer-catalog" element={<AdminOfferCatalogPage />} />
        {/* Gov Dossier moved onto Our Services (16 Nov 2026); old links land on its section there. */}
        <Route path="/admin/gov-dossier" element={<Navigate to="/admin/gov-services#dossier" replace />} />
        <Route path="/admin/case-studies/:id" element={<AdminCaseStudyDetailPage />} />
        <Route path="/admin/generator/:sourceSlug/:entrySlug" element={<AdminGeneratorPage />} />
        <Route path="/admin/work-ledger-health" element={<AdminWorkLedgerHealthPage />} />
        <Route path="/admin/automation" element={<AdminAutomationPage />} />
        <Route path="/admin/reports" element={<AdminReportsPage />} />
        <Route path="/admin/cb-system" element={<CbSystemCommand />} />
        {/* Old "Run My Day" port retired — it duplicated the advisor's /my-day.
            Redirect the old URL to the CB System Command dashboard. */}
        <Route path="/admin/ops" element={<Navigate to="/admin/cb-system" replace />} />
        {/* Project lifecycle. Ships dark behind ENABLE_PROJECT_LIFECYCLE; the page renders the
            disabled answer explicitly rather than an empty state. */}
        {lifecycleRoutes}
      </Route>
    </Route>
  </>
);

export default adminRoutes;
