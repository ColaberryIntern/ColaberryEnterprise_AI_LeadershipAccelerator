import React, { lazy } from 'react';
import { Route, Navigate, useParams } from 'react-router-dom';

/**
 * The Revenue routes (RV1.1), moved out of routes/adminRoutes.tsx, which sat one line under the 500-line ceiling.
 * Every path, redirect and component is exactly what adminRoutes.tsx declared before the move; RV1.3 wraps these
 * in the Revenue workspace shell. The Campus HQ drift guard and the one-door guard read this file as well as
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
    <Route key="/admin/revenue" path="/admin/revenue" element={<AdminRevenueDashboardPage />} />,
    /*
      R13 - one revenue surface. The Commercialization board's tiles are cards on the
      Revenue Room now. This redirects rather than 404s because the old path is in
      bookmarks, in Basecamp comments and in a year of session logs, and a dead link
      teaches a reader the page was deleted when it was merged.
    */
    <Route key="/admin/commercialization" path="/admin/commercialization" element={<Navigate to="/admin/revenue-room" replace />} />,
    <Route key="/admin/revenue-room" path="/admin/revenue-room" element={<AdminRevenueRoomPage />} />,
    // R16 - the Revenue Flow dashboard moved INTO the Revenue Room. Kept as a redirect so
    // any link anyone saved while it was its own page still resolves.
    <Route key="/admin/revenue-flow" path="/admin/revenue-flow" element={<Navigate to="/admin/revenue-room" replace />} />,
    <Route key="/admin/revenue-room/:cardKey" path="/admin/revenue-room/:cardKey" element={<AdminRevenueRoomDrilldownPage />} />,
    <Route key="/admin/refunds" path="/admin/refunds" element={<AdminRefundsPage />} />,
    <Route key="/admin/pipeline" path="/admin/pipeline" element={<AdminPipelinePage />} />,
    <Route key="/admin/leads" path="/admin/leads" element={<AdminLeadsPage />} />,
    /*
      RETIRED 2026-09-10. The 360 profile is a superset of the lead detail page (all 18 of its
      fields are among the 360's 94, and the write components are the same), so /admin/leads/:id
      redirects there. Every bookmark, email link and external reference must keep working.
    */
    <Route key="/admin/leads/:id" path="/admin/leads/:id" element={<LeadDetailRedirect />} />,
    // W32: Enterprise clients, from Book a demo pilot to signed.
    <Route key="/admin/enterprise-clients" path="/admin/enterprise-clients" element={<AdminEnterpriseClientsPage />} />,
    <Route key="/admin/enterprise-clients/:id" path="/admin/enterprise-clients/:id" element={<AdminEnterpriseClientsPage />} />,
    <Route key="/admin/opportunities" path="/admin/opportunities" element={<AdminOpportunitiesPage />} />,
    <Route key="/admin/funnel" path="/admin/funnel" element={<AdminFunnelPage />} />,
    <Route key="/admin/lead-queue" path="/admin/lead-queue" element={<LeadQueuePage />} />,
  ];
}
