import React, { lazy } from 'react';
import { Route } from 'react-router-dom';
import { hubRoute } from '../hubRoute';

/**
 * AN2.4: the Settings group's System hub, moved out of routes/adminRoutes.tsx unchanged and wrapped in its hub frame
 * (routes/hubRoute.tsx). Paths, pages and guards are pinned by routes/__tests__/adminRouteTable.test.tsx.
 */
const PlatformOperationsLayout = lazy(() => import('../../pages/admin/system/operations/PlatformOperationsLayout'));
const OperationsFleetTab = lazy(() => import('../../pages/admin/system/operations/FleetTab'));
const OperationsFailuresTab = lazy(() => import('../../pages/admin/system/operations/FailuresTab'));
const AdminSettingsPage = lazy(() => import('../../pages/admin/AdminSettingsPage'));
const AdminEventLedgerPage = lazy(() => import('../../pages/admin/AdminEventLedgerPage'));
const OrchestrationHealthPage = lazy(() => import('../../pages/admin/OrchestrationHealthPage'));
const AdminTicketBoardPage = lazy(() => import('../../pages/admin/AdminTicketBoardPage'));
const GovernanceCommandCenter = lazy(() => import('../../pages/admin/GovernanceCommandCenter'));
const AdminGovernancePolicyPage = lazy(() => import('../../pages/admin/AdminGovernancePolicyPage'));
const AdminWorkLedgerHealthPage = lazy(() => import('../../pages/admin/AdminWorkLedgerHealthPage'));
const AdminAutomationPage = lazy(() => import('../../pages/admin/AdminAutomationPage'));
const AdminReportsPage = lazy(() => import('../../pages/admin/AdminReportsPage'));

function systemRoutes(): React.ReactElement[] {
  return [
    /* Platform Operations: layout plus child routes (like Comms Hub) so a refresh keeps the tab. Of seven
       designed tabs, Fleet and Failures (read-only) are built; the strip greys the rest rather than linking
       to empty screens. Section is 'system', derived from the NavLink in adminNav.ts. */
    <Route key="/admin/system/operations" path="/admin/system/operations" element={<PlatformOperationsLayout />}>
      <Route index element={<OperationsFleetTab />} />
      <Route path="failures" element={<OperationsFailuresTab />} />
    </Route>,
    <Route key="/admin/settings" path="/admin/settings" element={<AdminSettingsPage />} />,
    <Route key="/admin/events" path="/admin/events" element={<AdminEventLedgerPage />} />,
    /* Two read-only views, each on its own path so it can carry its own section (see OrchestrationHealthPage). */
    <Route key="/admin/orchestration-health" path="/admin/orchestration-health" element={<OrchestrationHealthPage />} />,
    <Route key="/admin/tickets" path="/admin/tickets" element={<AdminTicketBoardPage />} />,
    <Route key="/admin/governance" path="/admin/governance" element={<GovernanceCommandCenter />} />,
    <Route key="/admin/governance-policy" path="/admin/governance-policy" element={<AdminGovernancePolicyPage />} />,
    <Route key="/admin/work-ledger-health" path="/admin/work-ledger-health" element={<AdminWorkLedgerHealthPage />} />,
    <Route key="/admin/automation" path="/admin/automation" element={<AdminAutomationPage />} />,
    <Route key="/admin/reports" path="/admin/reports" element={<AdminReportsPage />} />,
  ];
}

/** The Settings group's System hub, as a sibling for the admin route tree. */
export function settingsHubRoutes(): React.ReactElement[] {
  return [hubRoute('system', systemRoutes())];
}
