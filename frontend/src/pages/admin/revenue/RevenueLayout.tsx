import React, { useMemo } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PageHeader, PageHeaderNestingContext } from '../../../components/admin/shell';
import { useAuth } from '../../../contexts/AuthContext';
import ErrorBoundary from '../../../components/ui/ErrorBoundary';
import { sectionForPath } from '../../../components/Layout/adminNav';
import {
  TOOL_SECTIONS, WORK_SECTIONS, breadcrumbFor, canSee, isTabLive, screenById, screenHref, tabsOf,
  type RevenueScreen, type SectionKey,
} from './screens';
import { currentScreen } from './currentScreen';
import FlowStrip from './FlowStrip';
import { SUMMARY_ADMIN_ROLES, useRevenueSummary } from './revenueSummary';
import './revenue.css';

const REVENUE_SECTIONS: readonly SectionKey[] = ['revenue', 'leads', 'lead_queue'];
const SHELL_TITLE = 'Revenue';
const NESTING = { shellTitle: SHELL_TITLE };

/**
 * Whether ProtectedRoute would admit the viewer to a URL: the same rule it applies (sectionForPath, then canSection),
 * so the bar can never offer a link that bounces. A path with no section is left to the gate's own default.
 */
export function routeAdmits(href: string, canSection: (s: string) => boolean): boolean {
  const section = sectionForPath(href.split('?')[0]);
  return section ? canSection(section) : true;
}

/**
 * The Revenue Command Center shell (RV1.3, model AdmissionsOpsLayout.tsx). A pathless layout route around every
 * Revenue page, so each old URL renders its existing page inside the workspace and a refresh keeps the screen.
 * The section bar shows only what the viewer holds (spec rule 3: access is by section, not role): work sections
 * left, tools right. A section with tabs shows its live tabs under the bar. The pages keep their own PageHeader;
 * PageHeaderNestingContext turns it into a section heading under this shell's h1, without editing page logic.
 * A page that throws is caught here, under the bar, so the viewer can still move to another section; the boundary
 * is keyed on the path, so moving clears it. RV2.2: the flow strip sits between the section bar and the tabs.
 */
function SectionLink({ s, active, held }: { s: RevenueScreen; active: boolean; held: readonly string[] }): React.ReactElement {
  return (
    <li className="nav-item">
      <Link
        to={screenHref(s.id, held)}
        className={`nav-link rev-section-link${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
        data-testid={`rev-section-${s.id}`}
      >
        {s.title}
      </Link>
    </li>
  );
}

export default function RevenueLayout(): React.ReactElement {
  const { pathname, search } = useLocation();
  const { canSection, adminRole, meLoaded } = useAuth();
  const held = useMemo(() => REVENUE_SECTIONS.filter((k) => canSection(k)), [canSection]);
  const here = currentScreen(pathname, search);
  const activeId = here?.parent ?? null;
  const activeTabId = here ? (here.place === 'tab' ? here.id : here.tab ?? null) : null;
  const reachable = (s: RevenueScreen) => canSee(s, held) && routeAdmits(screenHref(s.id, held), canSection);
  // RV2.2: ask for the strip's numbers only for a login the endpoint admits (see revenueSummary.ts).
  const apiEnabled = meLoaded && SUMMARY_ADMIN_ROLES.includes(adminRole ?? '') && held.length > 0;
  const summary = useRevenueSummary(apiEnabled);
  // RV2.4: Today reads the same summary through the outlet, so it is fetched once per page.
  const outletContext = useMemo(() => ({ summary, held, apiEnabled }), [summary, held, apiEnabled]);
  const tabs = activeId ? tabsOf(activeId).filter((t) => isTabLive(t) && reachable(t)) : [];

  return (
    <div className="revenue-hub">
      <PageHeader
        title={SHELL_TITLE}
        subtitle="From the first visit to cash collected, in one place. All times are Central."
        icon="money-dollar-circle-line"
        breadcrumb={here ? breadcrumbFor(here, held) : undefined}
      />
      <nav aria-label="Revenue sections" className="rev-section-bar mb-3">
        <ul className="nav rev-section-group">
          {WORK_SECTIONS.filter(reachable).map((s) => (
            <SectionLink key={s.id} s={s} active={activeId === s.id} held={held} />
          ))}
        </ul>
        <ul className="nav rev-section-group rev-section-tools">
          {TOOL_SECTIONS.filter(reachable).map((s) => (
            <SectionLink key={s.id} s={s} active={activeId === s.id} held={held} />
          ))}
        </ul>
      </nav>
      <FlowStrip state={summary} activeId={activeId} held={held} reachable={reachable} />
      {tabs.length > 1 && (
        <nav aria-label={`${activeId ? screenById(activeId).title : ''} tabs`} className="rev-tab-bar mb-3" data-testid="rev-tab-bar">
          <ul className="nav nav-tabs">
            {tabs.map((t) => (
              <li className="nav-item" key={t.id}>
                <Link
                  to={t.path}
                  className={`nav-link${activeTabId === t.id ? ' active' : ''}`}
                  aria-current={activeTabId === t.id ? 'page' : undefined}
                  data-testid={`rev-tab-${t.id}`}
                >
                  {t.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <PageHeaderNestingContext.Provider value={NESTING}>
        <ErrorBoundary key={pathname}>
          <Outlet context={outletContext} />
        </ErrorBoundary>
      </PageHeaderNestingContext.Provider>
    </div>
  );
}
