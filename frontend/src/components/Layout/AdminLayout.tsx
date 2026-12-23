import React, { useMemo, useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import ErrorBoundary from '../ui/ErrorBoundary';
import SafeModeBanner from '../admin/SafeModeBanner';
import { useAdminCampusPresence } from './useAdminCampusPresence';
import { useAdminGovContractsNav } from './useAdminGovContractsNav';
import { useAdminAgentsNav } from './useAdminAgentsNav';
import { useAdminViewer } from './useAdminViewer';
import { subNavEntries, inactiveSubNavEntries, type NavSubCards } from './adminSubNav';
import { adminShellKind, showsPageChrome, showsSidebar } from './adminNavRail';
import { canGoBack } from './adminBackNav';
import { AdminSidebar } from './sidebar/AdminSidebar';
import { sidebarHubGroups, jumpResults } from './sidebar/sidebarModel';
import { useRailPrefs } from './sidebar/useSidebarPrefs';
import { useNeedsYou, NeedsYouContext } from './useNeedsYou';
import { needsYouView } from '../../adminOs/needsYou';

/**
 * The admin shell. This file owns WHO sees WHAT (auth, the viewer, live list data) and the page frame; `sidebar/`
 * only draws what it is given (AN1.1 split). Since AN1.3 the sidebar is built from the hub registry
 * (adminOs/hubs.ts) only; adminNav.ts stays as the legacy grouping that Campus HQ and the portal readers use.
 */
function AdminLayout() {
  const { logout, canSection, hasPortalAccount, meFallback, retryMe } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  useAdminCampusPresence(location.pathname, hasPortalAccount); // Campus HQ: online + on this page's floor
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [query, setQuery] = useState('');

  // Which shell this route gets, and whether its sidebar is a rail right now. The rules live in adminNavRail.ts so
  // they can be tested without a DOM. `sidebarOpen` above is a different thing: the MOBILE off-canvas drawer
  // (responsive.css translates the sidebar off screen under 992px). The rail is a desktop-only width change, so the
  // two never both apply - see the @media in admin-shell.css.
  const shellKind = adminShellKind(location.pathname);
  const { railed, toggleRailed } = useRailPrefs(shellKind);
  // /admin/intelligence gets no sidebar and no chrome. /admin/agents/* gets the sidebar, railed by default, beside the
  // agent page's own contextual sidebar, but no container padding, because the agent shell draws to the viewport edges.
  const hasSidebar = showsSidebar(shellKind);
  const pageChrome = showsPageChrome(shellKind);

  // Read during render rather than held in state: useLocation already re-renders this component on every
  // navigation, and window.history.state is only meaningful after the router has pushed.
  const backAvailable = canGoBack(typeof window === 'undefined' ? null : window.history.state);

  const handleLogout = () => { logout(); navigate('/admin/login'); };
  const closeMobile = () => setSidebarOpen(false);

  // RBAC: the viewer (useAdminViewer.ts), the same hook every hub's tab bar reads, so the two cannot disagree.
  const viewer = useAdminViewer();
  // Live lists (Agents, Contracts). Each fetch only fires for a holder of its section, and each list is already
  // row-scoped server-side. An empty feed hides its list, and a hub left with nothing is dropped (sidebarModel.ts).
  const subCards: NavSubCards = {
    gov: useAdminGovContractsNav(canSection('gov_contracts')),
    agents: useAdminAgentsNav(canSection('agents')),
  };
  const hubGroups = sidebarHubGroups(viewer, (source) => subNavEntries(source, subCards),
    (source) => inactiveSubNavEntries(source, subCards));
  const searchResults = jumpResults(viewer, query);
  // Needs you (AN3.2): one poll for the shell. The sidebar draws the group and badges; each hub's tab bar reads the
  // same view through NeedsYouContext. Rows come back already gated per viewer (needsYouService.ts).
  const needsYouRows = useNeedsYou(hasSidebar);
  const needsYou = useMemo(() => needsYouView(needsYouRows, viewer), [needsYouRows, viewer]);

  return (
    <div className={`d-flex min-vh-100 admin-shell${railed ? ' admin-shell--railed' : ''}`}>
      {sidebarOpen && hasSidebar && (
        <div className="admin-sidebar-backdrop" onClick={closeMobile} />
      )}

      {hasSidebar && (
        <AdminSidebar
          pathname={location.pathname} shellKind={shellKind} railed={railed} mobileOpen={sidebarOpen}
          backAvailable={backAvailable} hubGroups={hubGroups} needsYou={needsYou}
          searchResults={searchResults} query={query} meFallback={meFallback}
          onQuery={setQuery} onBack={() => navigate(-1)} onToggleRail={toggleRailed} onNavigate={closeMobile}
          onLogout={handleLogout} onRetryMe={retryMe}
        />
      )}

      {/* `admin-content` carries the left offset that clears the fixed sidebar, including for the agent workspace.
          The fullscreen route keeps the inline style, because it has no sidebar to clear. */}
      <div
        className={`${hasSidebar ? 'admin-content' : ''} flex-grow-1`}
        style={hasSidebar ? undefined : { minHeight: '100vh', background: 'var(--surface-subtle)' }}
      >
        {/* The hamburger is the only way to the nav under 992px, where the sidebar is off-canvas and the rail does
            not apply. */}
        {hasSidebar && (
          <div className="admin-mobile-header">
            <button
              className="btn btn-sm btn-outline-secondary admin-sidebar-toggle"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle sidebar"
            >
              <i className="ri-menu-line" aria-hidden="true" />
            </button>
            {/* --red-700 (6.2:1 on white). The brand --red-500 is 3.85:1, under the 4.5:1 minimum for text. */}
            <span className="fw-bold admin-mobile-header__brand" style={{ color: 'var(--red-700)' }}>Colaberry Admin</span>
          </div>
        )}

        {pageChrome && <SafeModeBanner />}

        <div className={pageChrome ? 'container-fluid px-4 py-4' : ''}>
          <ErrorBoundary>
            <NeedsYouContext.Provider value={needsYou}>
              <Outlet />
            </NeedsYouContext.Provider>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}

export default AdminLayout;
