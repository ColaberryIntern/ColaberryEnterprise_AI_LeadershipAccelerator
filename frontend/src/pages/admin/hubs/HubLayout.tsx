import React, { useMemo } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PageHeader, PageHeaderNestingContext } from '../../../components/admin/shell';
import ErrorBoundary from '../../../components/ui/ErrorBoundary';
import { useAdminViewer } from '../../../components/Layout/useAdminViewer';
import { HUBS, type Hub, type VisibleTab } from '../../../adminOs/hubs';
import { hubFrame, isInAppHref } from './hubFrame';
import './hub.css';

/**
 * The page frame of one hub (AN2.1, model pages/admin/revenue/RevenueLayout.tsx): the hub title and breadcrumb,
 * then the hub's tab bar for this viewer, then the old page, unchanged. It is the element of a pathless layout
 * route (routes/hubRoute.tsx), so every old URL renders its existing page inside the frame and a refresh keeps the
 * tab. The old page keeps its own PageHeader; PageHeaderNestingContext turns it into a section heading under this
 * h1 (and hides it when it only repeats the hub's name). A page that throws is caught under the bar, keyed on the
 * path, so the viewer can still pick another tab. `hubs` exists so a test can hand in a fixture hub.
 */
function TabLink({ t, active }: { t: VisibleTab; active: boolean }): React.ReactElement {
  const href = t.href as string;
  const cls = `nav-link hub-tab-link${active ? ' active' : ''}`;
  if (t.newTab || !isInAppHref(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls} data-testid={`hub-tab-${t.key}`}>
        {t.label}
        <i className="ri-external-link-line ms-1" aria-hidden="true" />
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link to={href} className={cls} aria-current={active ? 'page' : undefined} data-testid={`hub-tab-${t.key}`}>
      {t.label}
    </Link>
  );
}

export default function HubLayout({ hubKey, hubs = HUBS }: { hubKey: string; hubs?: readonly Hub[] }): React.ReactElement {
  const { pathname } = useLocation();
  const who = useAdminViewer();
  const hub = hubs.find((h) => h.key === hubKey);
  const frame = useMemo(() => (hub ? hubFrame(hub, pathname, who) : null), [hub, pathname, who]);
  const nesting = useMemo(() => ({ shellTitle: hub?.label ?? '' }), [hub]);
  // An unknown hub key is a wiring mistake, not a viewer's problem: show the page without a frame.
  if (!hub || !frame) return <Outlet />;

  return (
    <div className="admin-hub" data-testid={`hub-${hub.key}`}>
      <PageHeader title={frame.title} icon={frame.icon} breadcrumb={frame.crumbs} />
      {frame.tabs.length > 1 && (
        <nav aria-label={`${hub.label} tabs`} className="hub-tab-bar mb-3" data-testid="hub-tab-bar">
          <ul className="nav nav-tabs">
            {frame.tabs.map((t) => (
              <li className="nav-item" key={t.key}>
                <TabLink t={t} active={frame.activeKey === t.key} />
              </li>
            ))}
          </ul>
        </nav>
      )}
      <PageHeaderNestingContext.Provider value={nesting}>
        <ErrorBoundary key={pathname}>
          <Outlet />
        </ErrorBoundary>
      </PageHeaderNestingContext.Provider>
    </div>
  );
}
