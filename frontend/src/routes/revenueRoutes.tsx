import React, { lazy } from 'react';
import { Route, Navigate, useParams } from 'react-router-dom';

/**
 * The Revenue routes (RV1.1), moved out of routes/adminRoutes.tsx, which sat one line under the 500-line ceiling.
 * RV1.3 wraps every page in the Revenue workspace shell, a pathless layout route, so each old URL renders its
 * existing page inside the shell. Per M0 Q2 (A2) Today takes /admin/revenue and the old Revenue dashboard moves to
 * /admin/revenue/cash. The three redirects stay outside the shell: they render nothing of their own. The Campus HQ drift guard and the one-door guard read this file as well as
 * adminRoutes.tsx, so a route here still counts as a real admin route.
 */
const AdminRevenueDashboardPage = lazy(() => import('../pages/admin/AdminRevenueDashboardPage'));
// R1 - the Revenue Room. Its API lives under the already-classified
// /api/admin/commercialization prefix; only the page path is its own.
const AdminRevenueRoomPage = lazy(() => import('../pages/admin/AdminRevenueRoomPage'));
// R4 - the drill-down behind one Revenue Room card. Not in adminNav: it is reached by clicking
// a card, and a nav entry for a page that needs a :cardKey would link to nothing.
const AdminRevenueRoomDrilldownPage = lazy(() => import('../pages/admin/AdminRevenueRoomDrilldownPage'));
const AdminRefundsPage = lazy(() => import('../pages/admin/AdminRefundsPage'));
const AdminLeadsPage = lazy(() => import('../pages/admin/AdminLeadsPage'));
const AdminPipelinePage = lazy(() => import('../pages/admin/AdminPipelinePage'));
const AdminEnterpriseClientsPage = lazy(() => import('../pages/admin/AdminEnterpriseClientsPage'));
const AdminOpportunitiesPage = lazy(() => import('../pages/admin/AdminOpportunitiesPage'));
const AdminFunnelPage = lazy(() => import('../pages/admin/AdminFunnelPage'));
const LeadQueuePage = lazy(() => import('../pages/admin/LeadQueuePage'));
// RV1.3: the workspace shell and the placeholder for screens not built yet (the two tools). RV2.4: Today.
const RevenueLayout = lazy(() => import('../pages/admin/revenue/RevenueLayout'));
const RevenuePlaceholder = lazy(() => import('../pages/admin/revenue/RevenuePlaceholder'));
const TodayPage = lazy(() => import('../pages/admin/revenue/today/TodayPage'));

/**
 * /admin/leads/:id -> the 360 profile for that lead.
 *
 * `replace` so Back returns to wherever the reader came from rather than
 * bouncing them through the retired URL again.
 */
export function LeadDetailRedirect(): React.ReactElement {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/admin/people/${encodeURIComponent(`lead:${id}`)}`} replace />;
}

/** The Revenue group's routes, as siblings for the admin route tree (keys are the paths). */
export function revenueChildRoutes(): React.ReactElement[] {
  return [
    <Route key="revenue-shell" element={<RevenueLayout />}>
      <Route path="/admin/revenue" element={<TodayPage />} />
      <Route path="/admin/revenue/cash" element={<AdminRevenueDashboardPage />} />
      <Route path="/admin/revenue-room" element={<AdminRevenueRoomPage />} />
      <Route path="/admin/revenue-room/:cardKey" element={<AdminRevenueRoomDrilldownPage />} />
      <Route path="/admin/refunds" element={<AdminRefundsPage />} />
      <Route path="/admin/pipeline" element={<AdminPipelinePage />} />
      <Route path="/admin/leads" element={<AdminLeadsPage />} />
      {/* W32: Enterprise clients, from Book a demo pilot to signed. */}
      <Route path="/admin/enterprise-clients" element={<AdminEnterpriseClientsPage />} />
      <Route path="/admin/enterprise-clients/:id" element={<AdminEnterpriseClientsPage />} />
      <Route path="/admin/opportunities" element={<AdminOpportunitiesPage />} />
      <Route path="/admin/funnel" element={<AdminFunnelPage />} />
      <Route path="/admin/lead-queue" element={<LeadQueuePage />} />
      <Route path="/admin/revenue/agent" element={<RevenuePlaceholder id="agent" />} />
      <Route path="/admin/revenue/approvals" element={<RevenuePlaceholder id="approvals" />} />
      <Route path="/admin/revenue/*" element={<RevenueNotFound />} />
    </Route>,
    /*
      R13 - one revenue surface. The Commercialization board's tiles are cards on the
      Revenue Room now. This redirects rather than 404s because the old path is in
      bookmarks, in Basecamp comments and in a year of session logs, and a dead link
      teaches a reader the page was deleted when it was merged.
    */
    <Route key="/admin/commercialization" path="/admin/commercialization" element={<Navigate to="/admin/revenue-room" replace />} />,
    // R16 - the Revenue Flow dashboard moved INTO the Revenue Room. Kept as a redirect so
    // any link anyone saved while it was its own page still resolves.
    <Route key="/admin/revenue-flow" path="/admin/revenue-flow" element={<Navigate to="/admin/revenue-room" replace />} />,
    /*
      RETIRED 2026-09-10. The 360 profile is a superset of the lead detail page (all 18 of its
      fields are among the 360's 94, and the write components are the same), so /admin/leads/:id
      redirects there. Every bookmark, email link and external reference must keep working.
    */
    <Route key="/admin/leads/:id" path="/admin/leads/:id" element={<LeadDetailRedirect />} />,
  ];
}

function RevenueNotFound(): React.ReactElement {
  return (
    <div className="alert alert-secondary" role="status" data-testid="rev-not-found">
      This page is not part of the Revenue workspace. Use the section bar to choose a screen.
    </div>
  );
}
