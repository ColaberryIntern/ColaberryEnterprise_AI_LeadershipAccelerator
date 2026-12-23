import React, { lazy } from 'react';
import { Route } from 'react-router-dom';
import { hubRoute } from '../hubRoute';

/**
 * AN2.2: the Home hub's routes, moved out of routes/adminRoutes.tsx unchanged and wrapped in the hub frame
 * (routes/hubRoute.tsx). Paths, pages and guards are pinned by routes/__tests__/adminRouteTable.test.tsx.
 */
const AdminDashboardPage = lazy(() => import('../../pages/admin/AdminDashboardPage'));
const WarRoomPage = lazy(() => import('../../pages/admin/WarRoomPage'));
const CEOCommandCenter = lazy(() => import('../../pages/admin/CEOCommandCenter'));
const AdminTrustCenterPage = lazy(() => import('../../pages/admin/AdminTrustCenterPage'));
const AdminExecutiveNarrativePage = lazy(() => import('../../pages/admin/AdminExecutiveNarrativePage'));

export function homeHubRoutes(): React.ReactElement[] {
  return [
    hubRoute('home', [
      <Route key="/admin/dashboard" path="/admin/dashboard" element={<AdminDashboardPage />} />,
      /* War Room stays. It was redirected into the Command Center on 2026-09-06 and
         that was wrong: War Room composes six sources (admin stats, revenue
         dashboard, live metrics, alerts, feed, visitor stats) and the Command
         Center had absorbed two of them. Redirecting a richer page into a
         thinner one loses working tooling, and "only owner and admin hold
         war_room" was an argument about who is affected, not about what is
         lost. The redirect is reverted until the Command Center actually
         covers what this page does. */
      <Route key="/admin/war-room" path="/admin/war-room" element={<WarRoomPage />} />,
      <Route key="/admin/ceo" path="/admin/ceo" element={<CEOCommandCenter />} />,
      <Route key="/admin/trust" path="/admin/trust" element={<AdminTrustCenterPage />} />,
      <Route key="/admin/executive-narrative" path="/admin/executive-narrative" element={<AdminExecutiveNarrativePage />} />,
    ]),
  ];
}
