import React, { lazy } from 'react';
import { Route, Navigate, useLocation } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import AdminLayout from '../components/Layout/AdminLayout';
const AdminChangePasswordPage = lazy(() => import('../pages/admin/AdminChangePasswordPage'));
const AdmissionsOpsLayout = lazy(() => import('../pages/admin/admissionsOps/AdmissionsOpsLayout'));
const AdminLoginPage = lazy(() => import('../pages/admin/AdminLoginPage'));
const DiscordOfficeBotPage = lazy(() => import('../pages/admin/DiscordOfficeBotPage'));
const AdminCohortDetailPage = lazy(() => import('../pages/admin/AdminCohortDetailPage'));
const AdminBusinessAccountsPage = lazy(() => import('../pages/admin/AdminBusinessAccountsPage'));
const AdminBusinessAccountDetailPage = lazy(() => import('../pages/admin/AdminBusinessAccountDetailPage'));

// AF2.1 - the landing a domain owner sees after bridging in from the portal.
const AdminMyDomainPage = lazy(() => import('../pages/admin/AdminMyDomainPage'));
// AF4.2 - file a change request, and (for an admin) decide one.
const AdminChangeRequestsPage = lazy(() => import('../pages/admin/AdminChangeRequestsPage'));
// Maya's go-live console and her outbound queue were two standalone pages for a few hours on
// 2026-11-15, then folded into the agent workspace, which already had an enable control, a
// Tools & access tab and an email queue. Ali: "I'm curious as to why you didn't integrate into
// the current agent system". These two URLs still resolve, as redirects, because they were
// pasted and bookmarked while they existed and a dead admin link reads as a deleted feature.
const AdminMayaLegacyRedirect = lazy(() => import('../pages/admin/AdminMayaLegacyRedirect'));
const AdminToolRequestReviewPage = lazy(() => import('../pages/admin/AdminToolRequestReviewPage'));
const AdminCapabilityBoardPage = lazy(() => import('../pages/admin/AdminCapabilityBoardPage'));
const ApprovalRequestsPage = lazy(() => import('../pages/admin/ApprovalRequestsPage'));
const AdminGovQualificationPage = lazy(() => import('../pages/admin/AdminGovQualificationPage'));
// What we SELL (price list), as against what we CAN DO (Our Services, the line above). Its own page
// because the two answer different questions and because AdminGovServicesPage is already near the
// 500-line ceiling.
const AdminOfferCatalogPage = lazy(() => import('../pages/admin/AdminOfferCatalogPage'));
const AdminGeneratorPage = lazy(() => import('../pages/admin/AdminGeneratorPage'));
import lifecycleRoutes from './lifecycleRoutes';
import { revenueChildRoutes } from './revenueRoutes';
import { homeHubRoutes } from './hubRoutes/home';
import { growHubRoutes } from './hubRoutes/grow';
import { studentsHubRoutes } from './hubRoutes/students';
import { teamHubRoutes } from './hubRoutes/team';
import { settingsHubRoutes } from './hubRoutes/settings';
import { admissionsOpsChildRoutes } from '../pages/admin/admissionsOps/admissionsOpsRoutes';
const AdminPortalEnterPage = lazy(() => import('../pages/admin/AdminPortalEnterPage'));
// D4 (P4-01) Colaberry Live. Both render outside AdminLayout; see the routes below.
const StudioIndexPage = lazy(() => import('../pages/admin/live/StudioIndexPage'));
// SP1.4: printable Solution Pack flyers, outside AdminLayout so the print carries no admin chrome.
const SolutionPackFlyerPage = lazy(() => import('../pages/admin/solutionPacks/SolutionPackFlyerPage'));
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
      {/* SP1.4: a print sheet (two half-page flyers per letter page); the API enforces the synapse_connect section. */}
      <Route path="/admin/card-performance/packs/:slug/flyer" element={<SolutionPackFlyerPage />} />
      <Route element={<AdminLayout />}>
        {/* AN2.2 to AN2.4: Home and every framed hub (Grow: Marketing, Communications, Gov Contracts; Students:
            Students, Placement, Program, Interns; Team & AI: AI Workforce, Intelligence; Settings: System) live in
            routes/hubRoutes/, each wrapped in its hub frame. Revenue and Admissions & Ops keep their own shells below.
            routes/__tests__/adminRouteTable.test.tsx pins every path to its page and guards. */}
        {homeHubRoutes()}
        {growHubRoutes()}
        {studentsHubRoutes()}
        {teamHubRoutes()}
        {settingsHubRoutes()}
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
        {/* Operations Center is merged into AI Organization (Mission Control is its home). */}
        <Route path="/admin/ops-center" element={<Navigate to="/admin/workforce" replace />} />
        <Route path="/admin/my-domain" element={<AdminMyDomainPage />} />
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
        {/* Real-enforcement scoping, Phase 1 (2026-09-20) — the first real UI
            for the already-real approval-requests backend routes. */}
        <Route path="/admin/approval-requests" element={<ApprovalRequestsPage />} />
        <Route path="/admin/ai-settings" element={<Navigate to="/admin/intelligence" replace />} />
        <Route path="/admin/brands" element={<RedirectKeepingQuery to="/admin/marketing/brands" />} />
        <Route path="/admin/gov-qualification" element={<AdminGovQualificationPage />} />
        <Route path="/admin/offer-catalog" element={<AdminOfferCatalogPage />} />
        {/* Gov Dossier moved onto Our Services (16 Nov 2026); old links land on its section there. */}
        <Route path="/admin/gov-dossier" element={<Navigate to="/admin/gov-services#dossier" replace />} />
        <Route path="/admin/generator/:sourceSlug/:entrySlug" element={<AdminGeneratorPage />} />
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
