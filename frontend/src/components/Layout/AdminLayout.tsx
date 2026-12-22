import React, { useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import ErrorBoundary from '../ui/ErrorBoundary';
import SafeModeBanner from '../admin/SafeModeBanner';
import { PINNED_LINKS, ALL_LINKS, visibleNavGroups, NavLink as NavLinkT } from './adminNav';
import { resolveLink, linkMatchesQuery } from './adminNavResolve';
import { useAdminCampusPresence } from './useAdminCampusPresence';
import { useAdminGovContractsNav } from './useAdminGovContractsNav';
import { useAdminAgentsNav } from './useAdminAgentsNav';
import { FULL_ADMIN_LINKS, isFullAdmin } from './fullAdminNav';
import { subNavEntries, type NavSubCards } from './adminSubNav';
import { adminShellKind, showsPageChrome, showsSidebar } from './adminNavRail';
import { canGoBack } from './adminBackNav';
import { AdminSidebar } from './sidebar/AdminSidebar';
import type { SidebarGroupData } from './sidebar/SidebarGroup';
import { useRailPrefs } from './sidebar/useSidebarPrefs';

/**
 * The admin shell. This file owns WHO sees WHAT (auth, section filtering, live sub-list data) and the page frame;
 * `sidebar/` only draws what it is given (AN1.1 split, 2026-12-22: the file was 3 lines under the hard ceiling).
 */
function AdminLayout() {
  const { logout, canSection, hasPortalAccount, adminRole, mgmtRole, meLoaded, meFallback, retryMe } = useAuth();
  const fullAdminLinks = isFullAdmin({ adminRole, mgmtRole, meLoaded }) ? FULL_ADMIN_LINKS : [];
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

  // Read during render rather than held in state: useLocation already re-renders this component on every
  // navigation, and window.history.state is only meaningful after the router has pushed.
  const backAvailable = canGoBack(typeof window === 'undefined' ? null : window.history.state);

  const handleLogout = () => { logout(); navigate('/admin/login'); };
  const closeMobile = () => setSidebarOpen(false);

  // RBAC: only show pinned links / groups / search hits the logged-in admin's role may access (canSection is
  // permissive until /me resolves, so legacy admins never flash an empty nav). The backend enforces the same.
  const pinned = PINNED_LINKS.map((l) => resolveLink(l, canSection)).filter(
    (l): l is NavLinkT => !!l && (!l.requiresMgmtBridge || hasPortalAccount),
  ); // resolveLink (RV1.4): the one Revenue entry opens a sales rep's or reviewer's own section.
  // Per-contract and per-agent sub-items for the nested sub-list nodes. Each fetch only fires for a holder of its
  // section, and each list is already row-scoped server-side. Empty => the node is not rendered at all.
  // READ BEFORE `groups`, because a group can be kept alive by a sub-list alone.
  const subCards: NavSubCards = {
    gov: useAdminGovContractsNav(canSection('gov_contracts')),
    agents: useAdminAgentsNav(canSection('agents')),
  };

  // Filter per LINK (a link may carry its own section, e.g. Leads/Pipeline sit in the Revenue group but belong to
  // the narrower 'leads' section), then drop any group left with nothing in it. "Nothing in it" counts SUB-LISTS as
  // well as links (see `visibleNavGroups`): counting only links hid the Agents node from agent builders whose roles
  // do not carry `internship`.
  const groups: SidebarGroupData[] = visibleNavGroups(
    (section) => canSection(section),
    (sl) => subNavEntries(sl.source, subCards).length > 0,
  ).map((group) => {
    const label = group.label as string;
    // C92: a group's LIVE sub-lists, declared in adminNav.ts (`subLists`). Shown only for a holder of the sub-list's
    // section and only when its feed returned rows. The Campus HQ building renders the same declaration through the
    // same mapping (adminSubNav.ts), so the two stay in sync. Collapse keys are `<group>::<source>`.
    const subs = (group.subLists ?? [])
      .map((sl) => ({ key: `${label}::${sl.source}`, label: sl.label, icon: `ri-${sl.icon}`,
        entries: canSection(sl.section) ? subNavEntries(sl.source, subCards) : [] }))
      .filter((sl) => sl.entries.length > 0);
    return { label, links: group.links, subs };
  });

  const q = query.trim().toLowerCase();
  const searchResults = q
    ? [...ALL_LINKS.map((l) => resolveLink(l, canSection)).filter(
        (l): l is NavLinkT => !!l && linkMatchesQuery(l, q) && (!l.requiresMgmtBridge || hasPortalAccount),
      ), ...fullAdminLinks.filter((l) => l.label.toLowerCase().includes(q))]
    : null;

  // /admin/intelligence gets no sidebar and no chrome. /admin/agents/* gets the sidebar, railed by default, beside the
  // agent page's own contextual sidebar, but no container padding, because the agent shell draws to the viewport edges.
  const hasSidebar = showsSidebar(shellKind);
  const pageChrome = showsPageChrome(shellKind);

  return (
    <div className={`d-flex min-vh-100 admin-shell${railed ? ' admin-shell--railed' : ''}`}>
      {sidebarOpen && hasSidebar && (
        <div className="admin-sidebar-backdrop" onClick={closeMobile} />
      )}

      {hasSidebar && (
        <AdminSidebar
          pathname={location.pathname} shellKind={shellKind} railed={railed} mobileOpen={sidebarOpen}
          backAvailable={backAvailable} pinned={pinned} fullAdminLinks={fullAdminLinks} groups={groups}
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
            <Outlet />
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}

export default AdminLayout;
