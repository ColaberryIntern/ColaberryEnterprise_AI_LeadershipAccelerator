import React, { useMemo } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PageHeader, PageHeaderNestingContext } from '../../../components/admin/shell';
import ErrorBoundary from '../../../components/ui/ErrorBoundary';
import { useAdminViewer } from '../../../components/Layout/useAdminViewer';
import { HUBS, type Hub } from '../../../adminOs/hubs';
import { hubFrame, isInAppHref, type FrameTab } from './hubFrame';
import { useNeedsYouView } from '../../../components/Layout/useNeedsYou';
import { NeedsYouBadge } from '../../../components/Layout/sidebar/NeedsYou';
import './hub.css';

/**
 * The page frame of one hub (AN2.1, model pages/admin/revenue/RevenueLayout.tsx): the hub title and breadcrumb,
 * then the hub's tab bar for this viewer, then the old page, unchanged. It is the element of a pathless layout
 * route (routes/hubRoute.tsx), so every old URL renders its existing page inside the frame and a refresh keeps the
 * tab. The old page keeps its own PageHeader; PageHeaderNestingContext turns it into a section heading under this
 * h1 (and hides it when it only repeats the hub's name). A page that throws is caught under the bar, keyed on the
 * path, so the viewer can still pick another tab. `hubs` exists so a test can hand in a fixture hub.
 */
function TabLink({ t, active, badge }: { t: FrameTab; active: boolean; badge?: number }): React.ReactElement {
  const { href } = t;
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
      {badge ? <NeedsYouBadge count={badge} /> : null}
    </Link>
  );
}

/** The live-list tab this page belongs to (Contracts, Agents): it has no page of its own, so it is shown, not linked. */
function LiveHere({ tab }: { tab: { key: string; label: string } }): React.ReactElement {
  return (
    <li className="nav-item">
      <span className="nav-link hub-tab-link active" aria-current="page" data-testid={`hub-tab-${tab.key}`}>{tab.label}</span>
    </li>
  );
}

export default function HubLayout({ hubKey, hubs = HUBS }: { hubKey: string; hubs?: readonly Hub[] }): React.ReactElement {
  const { pathname } = useLocation();
  const who = useAdminViewer();
  // AN3.2: the purple Needs you count on the tab whose queue waits on the viewer (null outside the admin shell).
  const needsYou = useNeedsYouView();
  const hub = hubs.find((h) => h.key === hubKey);
  const frame = useMemo(() => (hub ? hubFrame(hub, pathname, who) : null), [hub, pathname, who]);
  const nesting = useMemo(() => ({ shellTitle: hub?.label ?? '' }), [hub]);
  // An unknown hub key is a wiring mistake, not a viewer's problem: show the page without a frame.
  if (!hub || !frame) return <Outlet />;

  return (
    <div className="admin-hub" data-testid={`hub-${hub.key}`}>
      <PageHeader title={frame.title} icon={frame.icon} breadcrumb={frame.crumbs} />
      {frame.tabs.length + (frame.liveTab ? 1 : 0) > 1 && (
        <nav aria-label={`${hub.label} tabs`} className="hub-tab-bar mb-3" data-testid="hub-tab-bar">
          <ul className="nav nav-tabs">
            {frame.tabs.map((t, i) => (
              <React.Fragment key={t.key}>
                {frame.liveTab && frame.liveTab.at === i && <LiveHere tab={frame.liveTab} />}
                <li className="nav-item">
                  <TabLink t={t} active={frame.activeKey === t.key} badge={needsYou?.byTab[`${hub.key}/${t.key}`]} />
                </li>
              </React.Fragment>
            ))}
            {frame.liveTab && frame.liveTab.at >= frame.tabs.length && <LiveHere tab={frame.liveTab} />}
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
