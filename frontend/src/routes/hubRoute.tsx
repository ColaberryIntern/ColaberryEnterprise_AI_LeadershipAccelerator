import React, { lazy } from 'react';
import { Route } from 'react-router-dom';

const HubLayout = lazy(() => import('../pages/admin/hubs/HubLayout'));

/**
 * Wrap a hub's existing routes in its page frame (AN2.1): a pathless layout route, so every old URL keeps its path
 * and its page and gains the hub's title, breadcrumb and tab bar. The children are the same <Route> elements the
 * route tree already had; nothing about their paths or guards changes. Keyed per hub so it sits among siblings.
 */
export function hubRoute(hubKey: string, children: React.ReactElement[]): React.ReactElement {
  return (
    <Route key={`hub-${hubKey}`} element={<HubLayout hubKey={hubKey} />}>
      {children}
    </Route>
  );
}
