import React, { useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import ErrorBoundary from '../ui/ErrorBoundary';
import SafeModeBanner from '../admin/SafeModeBanner';
import { PINNED_LINKS, NAV_GROUPS, ALL_LINKS, visibleNavGroups, NavLink as NavLinkT } from './adminNav';
import { resolveLink, linkMatchesQuery, linkActiveOn } from './adminNavResolve';
import { useAdminCampusPresence } from './useAdminCampusPresence';
import { useAdminGovContractsNav } from './useAdminGovContractsNav';
import { useAdminAgentsNav } from './useAdminAgentsNav';
import { FULL_ADMIN_LINKS, isFullAdmin } from './fullAdminNav';
import { subNavEntries, type NavSubCards } from './adminSubNav';
import {
  adminShellKind, isRailed, readRailPrefs, showsPageChrome, showsSidebar, toggleRail,
  RAIL_STORAGE_KEY, type RailPrefs,
} from './adminNavRail';
import { backTitle, canGoBack } from './adminBackNav';
import { fallbackNotice } from '../../contexts/adminSectionAccess';

const COLLAPSE_KEY = 'admin.nav.collapsed.v1';

/** A nested nav sub-item (gov contract / agent): the title on one line, the OWNER on a muted second line,
 *  so both nested nodes make clear who owns the tasks. */
function NavSubLink(
  { to, label, owner, icon, active, onNavigate, daysLeft }:
  { to: string; label: string; owner?: string; icon: string; active: boolean; onNavigate: () => void; daysLeft?: number | null },
) {
  // Urgency colour for the always-visible "days left" KPI: <=3 danger, <=7 warning, else calm. Mirrors deadlineTone.
  const dueColor = daysLeft == null ? undefined : daysLeft <= 3 ? '#ff6b6b' : daysLeft <= 7 ? '#ffc23d' : 'rgba(255,255,255,0.72)';
  return (
    <Link
      to={to}
      className={`admin-nav-link${active ? ' active' : ''}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
    >
      <i className={`${icon} admin-nav-ricon`} aria-hidden="true" />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.2, flex: 1 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        {owner && (
          <span style={{ fontSize: '0.75em', opacity: 0.65, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {owner}
          </span>
        )}
      </span>
      {daysLeft != null && (
        <span
          data-testid="gov-nav-daysleft"
          title={`${daysLeft} day${daysLeft === 1 ? '' : 's'} until the proposal is due`}
          style={{ marginLeft: 'auto', alignSelf: 'flex-end', fontSize: '0.72em', fontWeight: 700, color: dueColor, whiteSpace: 'nowrap' }}
        >
          {daysLeft}d
        </span>
      )}
    </Link>
  );
}

function NavItem(
  { link, active, onNavigate, railed }:
  { link: NavLinkT; active: boolean; onNavigate: () => void; railed?: boolean },
) {
  // Railed, the glyph is the only thing on screen, so the label has to survive in the
  // accessibility tree or the link loses its accessible name entirely. `visually-hidden`
  // (clip-path, defined in admin-shell.css) keeps it readable to assistive technology while
  // taking no space; `title` gives a sighted user the same word on hover. `display:none` or
  // dropping the span would have made 8 icons with no names, which is worse than no rail.
  const inner = (
    <>
      <i className={`ri-${link.icon} admin-nav-ricon`} aria-hidden="true" />
      <span className={railed ? 'visually-hidden' : undefined}>{link.label}</span>
    </>
  );
  const title = railed ? link.label : undefined;
  // External destinations / bridge-landing pages open in a new tab so the
  // current admin session stays put (mirrors the portal sidebar's Management
  // Portal link).
  if (link.newTab) {
    return (
      /* The visually-hidden suffix is not decoration. A sighted user sees the link move them to
         a new tab; a screen-reader user is given no warning at all unless the accessible name
         says so, and arrives somewhere with no way back. WCAG 3.2.5. */
      <a href={link.path} className="admin-nav-link" target="_blank" rel="noopener noreferrer" onClick={onNavigate} title={title}>
        {inner}
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link
      to={link.path}
      className={`admin-nav-link${active ? ' active' : ''}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      title={title}
    >
      {inner}
    </Link>
  );
}

function AdminLayout() {
  const { logout, canSection, hasPortalAccount, adminRole, mgmtRole, meLoaded, meFallback, retryMe } = useAuth();
  const fullAdminLinks = isFullAdmin({ adminRole, mgmtRole, meLoaded }) ? FULL_ADMIN_LINKS : [];
  const navigate = useNavigate();
  const location = useLocation();
  useAdminCampusPresence(location.pathname, hasPortalAccount); // Campus HQ: online + on this page's floor
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [query, setQuery] = useState('');

  // Which shell this route gets, and whether its sidebar is a rail right now. The rules live in
  // adminNavRail.ts so they can be tested without a DOM; this component only wires them up.
  //
  // `sidebarOpen` above is a different thing and stays untouched: it is the MOBILE off-canvas
  // drawer (responsive.css translates the sidebar off screen under 992px). The rail is a
  // desktop-only width change, so the two never both apply - see the @media in admin-shell.css.
  const shellKind = adminShellKind(location.pathname);
  const [railPrefs, setRailPrefs] = useState<RailPrefs>(() => {
    // localStorage itself can throw, not just hold a bad value (Safari private mode).
    try { return readRailPrefs(localStorage.getItem(RAIL_STORAGE_KEY)); } catch { return readRailPrefs(null); }
  });
  const railed = isRailed(railPrefs, shellKind);

  // Read during render rather than held in state: useLocation already re-renders this
  // component on every navigation, and window.history.state is only meaningful after
  // the router has pushed, so a snapshot taken once in an effect would go stale.
  const backAvailable = canGoBack(typeof window === 'undefined' ? null : window.history.state);

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(path + '/');

  // Which group contains the active route (so we can auto-expand it).
  // Depend on the pathname string (not the isActive closure) so the memo
  // recomputes on navigation without needing the react-hooks deps lint.
  const activeGroup = useMemo(
    () => NAV_GROUPS.find((g) => g.links.some((l) => isActive(l.path)))?.label ?? null,
    [location.pathname],
  );

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSE_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    // Default: collapse every group except the one holding the current route.
    const init: Record<string, boolean> = {};
    NAV_GROUPS.forEach((g) => { if (g.label) init[g.label] = true; });
    return init;
  });

  // Keep the active group open as the route changes.
  useEffect(() => {
    if (activeGroup) setCollapsed((c) => (c[activeGroup] ? { ...c, [activeGroup]: false } : c));
  }, [activeGroup]);

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed)); } catch { /* ignore */ }
  }, [collapsed]);

  useEffect(() => {
    try { localStorage.setItem(RAIL_STORAGE_KEY, JSON.stringify(railPrefs)); } catch { /* ignore */ }
  }, [railPrefs]);

  const toggleGroup = (label: string) =>
    setCollapsed((c) => ({ ...c, [label]: !c[label] }));

  /** Expand the rail, or collapse the sidebar back to it, for THIS shell only. */
  const toggleRailed = () => setRailPrefs((p) => toggleRail(p, shellKind));

  const handleLogout = () => { logout(); navigate('/admin/login'); };
  const closeMobile = () => setSidebarOpen(false);

  // RBAC: only show pinned links / groups / search hits the logged-in admin's
  // role may access (canSection is permissive until /me resolves, so legacy
  // admins never flash an empty nav). The backend enforces the same per-section.
  const pinned = PINNED_LINKS.map((l) => resolveLink(l, canSection)).filter(
    (l): l is NavLinkT => !!l && (!l.requiresMgmtBridge || hasPortalAccount),
  ); // resolveLink (RV1.4): the one Revenue entry opens a sales rep's or reviewer's own section.
  // Per-contract sub-items for the nested "Interns → Gov Contracts" node. The fetch only fires for a
  // viewer who holds `gov_contracts` (owner/Kes), and the list is already row-scoped server-side, so
  // owner/Kes see every contract. Empty ⇒ the node is not rendered at all.
  //
  // READ BEFORE `groups`, because a group can now be kept alive by a sub-list alone and the filter
  // needs to know whether that sub-list has anything in it.
  const subCards: NavSubCards = {
    gov: useAdminGovContractsNav(canSection('gov_contracts')),
    agents: useAdminAgentsNav(canSection('agents')),
  };

  // Filter per LINK (a link may carry its own section, e.g. Leads/Pipeline sit
  // in the Revenue group but belong to the narrower 'leads' section), then drop
  // any group left with nothing in it. Group-level filtering alone would hide
  // Leads from a sales rep who holds 'leads' but not 'revenue'.
  //
  // "Nothing in it" counts SUB-LISTS as well as links — see `visibleNavGroups`. Counting only
  // links hid the Agents node from six of the seven agent builders, with no refusal message,
  // because it hangs off the Interns group and their roles do not carry `internship`.
  const groups = visibleNavGroups(
    (section) => canSection(section),
    (sl) => subNavEntries(sl.source, subCards).length > 0,
  );

  // Per-agent sub-items for the nested "Interns → Agents" node — ALL agent domains (the fetch only fires
  // for an `agents` holder). Empty ⇒ the node is not rendered.

  const q = query.trim().toLowerCase();
  const searchResults = q
    ? [...ALL_LINKS.map((l) => resolveLink(l, canSection)).filter(
        (l): l is NavLinkT => !!l && linkMatchesQuery(l, q) && (!l.requiresMgmtBridge || hasPortalAccount),
      ), ...fullAdminLinks.filter((l) => l.label.toLowerCase().includes(q))]
    : null;

  // Admin nav rail (2026-12-03): this replaces the single `isImmersive` flag that used to
  // decide both of these at once. The flag's two routes wanted different things:
  //
  //   /admin/intelligence  still gets no sidebar and no chrome. Unchanged.
  //   /admin/agents/*      now DOES get the sidebar back, railed, beside the agent page's own
  //                        contextual sidebar - but still no container padding, because the
  //                        agent shell draws itself to the viewport edges.
  //
  // Hiding the sidebar on the agent pages is what Ali was hitting: a deep page whose only way
  // back to admin was one small breadcrumb in its own topbar.
  const hasSidebar = showsSidebar(shellKind);
  const pageChrome = showsPageChrome(shellKind);

  return (
    <div className={`d-flex min-vh-100 admin-shell${railed ? ' admin-shell--railed' : ''}`}>
      {sidebarOpen && hasSidebar && (
        <div className="admin-sidebar-backdrop" onClick={closeMobile} />
      )}

      {hasSidebar && (
        <aside
          id="admin-sidebar"
          className={`admin-sidebar${sidebarOpen ? ' open' : ''}${railed ? ' admin-sidebar--rail' : ''}`}
          role="navigation"
          aria-label="Admin navigation"
        >
          {/* No brand mark on the workspace shell, at either width. The agent page's own
              sidebar already draws this exact lockup (AgentDetailLayout's `.adv2-sidebar-brand`,
              which R1 deliberately changed TO the admin lockup back when the admin sidebar was
              not rendered on that route at all). With the sidebar restored beside it, drawing
              it here too would put two Colaberry marks a rail apart, which is the doubled brand
              R1 removed from this page. Suppressing it here rather than editing the agent page
              keeps that page byte-identical to what R1 through R3 shipped. */}
          <div className="admin-sidebar-brand">
            {/* Ali, 2026-12-03: "there should be a back button so you can go back to the page
                you came from." Icon-only at BOTH widths, unlike the nav links: the brand row
                already carries a mark, a wordmark and the rail toggle at 248px, and a fourth
                labelled control crowds it. The accessible name comes from aria-label instead.
                Disabled rather than hidden at the first history entry, where navigate(-1)
                would leave the admin console altogether. */}
            <button
              type="button"
              className="admin-back-btn"
              onClick={() => navigate(-1)}
              disabled={!backAvailable}
              aria-label={backTitle(backAvailable)}
              title={backTitle(backAvailable)}
            >
              <i className="ri-arrow-left-line" aria-hidden="true" />
            </button>
            {shellKind !== 'workspace' && (
              <img src="/colaberry-icon.png" alt="" width="30" height="30" className="logo-light" />
            )}
            {!railed && shellKind !== 'workspace' && (
              <span className="admin-sidebar-brand__name">Colaberry Admin</span>
            )}
            {/* The rail's expand/collapse control. In the brand row rather than floating on the
                page edge so it sits in the same place at both widths and never overlaps content.
                `aria-expanded` + `aria-controls` because this is a disclosure for the nav region,
                and the accessible name has to say which way it goes - an unlabelled chevron is
                the usual failure here. Hidden under 992px, where the sidebar is an off-canvas
                drawer driven by the hamburger instead (see admin-shell.css). */}
            <button
              type="button"
              className="admin-rail-toggle"
              onClick={toggleRailed}
              aria-expanded={!railed}
              aria-controls="admin-sidebar"
              aria-label={railed ? 'Expand navigation' : 'Collapse navigation'}
              title={railed ? 'Expand navigation' : 'Collapse navigation'}
            >
              <i className={railed ? 'ri-menu-unfold-line' : 'ri-menu-fold-line'} aria-hidden="true" />
            </button>
          </div>

          {railed ? (
            /* Railed, the search BOX cannot fit, but search is the fast path to all 37 links,
               so the icon stays as a button that expands the sidebar. Dropping search entirely
               would have made the rail a dead end for anything outside the 8 pinned links. */
            <div className="admin-nav-search admin-nav-search--rail">
              <button
                type="button"
                className="admin-rail-search-btn"
                onClick={toggleRailed}
                aria-label="Expand navigation to search"
                title="Search navigation"
              >
                <i className="ri-search-line" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="admin-nav-search">
              <i className="ri-search-line" aria-hidden="true" />
              <input
                type="search"
                className="admin-nav-search__input"
                placeholder="Jump to…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search navigation"
              />
            </div>
          )}

          {/* Never degrade quietly. When /me could not be resolved the menu on screen is a
              guess - either every link, or the last confirmed one - and saying which is the
              difference between a fallback and the silent deny-all this replaced. Railed,
              there is no room for the sentence, so the glyph expands the rail to show it. */}
          {meFallback && (railed ? (
            <div className="admin-nav-fallback admin-nav-fallback--rail">
              <button
                type="button"
                className="admin-nav-fallback__glyph"
                onClick={toggleRailed}
                aria-label="Permissions unconfirmed. Expand navigation for details."
                title="Permissions unconfirmed"
              >
                <i className="ri-error-warning-line" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="admin-nav-fallback" role="status">
              <span className="admin-nav-fallback__text">{fallbackNotice(meFallback)}</span>
              <button type="button" className="admin-nav-fallback__retry" onClick={retryMe}>
                Retry
              </button>
            </div>
          ))}

          <nav className="admin-nav-section">
            {/* Railed: the PINNED links only, as glyphs. Deliberately not every link - there are
                37 across 10 groups, and a 56px column of 37 icons scrolls and reads as noise,
                which is how icon rails usually fail. The pinned row is already the most-used
                set and it contains Dashboard, so "back to admin" from the agent workspace is
                one click, which was the whole ask. Group labels are text with no glyphs of
                their own, so they cannot be railed at all without inventing 10 icons; they come
                back the moment the rail expands, along with search. */}
            {railed ? (
              <div className="admin-nav-group admin-nav-group--pinned">
                {pinned.map((link) => (
                  <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} railed />
                ))}
                {fullAdminLinks.map((link) => (
                  <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} railed />
                ))}
              </div>
            ) : searchResults ? (
              <div className="admin-nav-group">
                {searchResults.length === 0 && (
                  <div className="admin-nav-empty">No matches</div>
                )}
                {searchResults.map((link) => (
                  <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} />
                ))}
              </div>
            ) : (
              <>
                <div className="admin-nav-group admin-nav-group--pinned">
                  {pinned.map((link) => (
                    <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} />
                  ))}
                  {fullAdminLinks.map((link) => (
                    <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} />
                  ))}
                </div>

                {groups.map((group) => {
                  const label = group.label as string;
                  const isCollapsed = !!collapsed[label];
                  const groupActive = group.links.some((l) => isActive(l.path));
                  return (
                    <div className="admin-nav-group" key={label}>
                      <button
                        type="button"
                        className={`admin-nav-group__header${groupActive ? ' has-active' : ''}`}
                        onClick={() => toggleGroup(label)}
                        aria-expanded={!isCollapsed}
                      >
                        <span>{label}</span>
                        <i className={`ri-arrow-${isCollapsed ? 'right' : 'down'}-s-line`} aria-hidden="true" />
                      </button>
                      {!isCollapsed && group.links.map((link) => (
                        <NavItem key={link.path} link={link} active={linkActiveOn(link, location.pathname)} onNavigate={closeMobile} />
                      ))}
                      {/* C92: a group's LIVE sub-lists, declared in adminNav.ts (`subLists`), one expandable node each (e.g. Interns ->
                          Gov Contracts, Agents). Shown only for a holder of the sub-list's section and only when its feed returned rows.
                          The Campus HQ building renders the same declaration through the same mapping (adminSubNav.ts), so the two stay in
                          sync: add a sub-list in adminNav.ts and both show it. Collapse keys are `<group>::<source>` (expanded by default). */}
                      {!isCollapsed && (group.subLists ?? []).map((sl) => {
                        const entries = canSection(sl.section) ? subNavEntries(sl.source, subCards) : [];
                        if (entries.length === 0) return null;
                        const subKey = `${label}::${sl.source}`;
                        const subOpen = !collapsed[subKey];
                        const subActive = entries.some((e) => isActive(e.to));
                        return (
                          <div className="admin-nav-group" style={{ marginLeft: 12, marginTop: 2 }} key={subKey}>
                            <button
                              type="button"
                              className={`admin-nav-group__header${subActive ? ' has-active' : ''}`}
                              onClick={() => toggleGroup(subKey)}
                              aria-expanded={subOpen}
                            >
                              <span>{sl.label}</span>
                              <i className={`ri-arrow-${subOpen ? 'down' : 'right'}-s-line`} aria-hidden="true" />
                            </button>
                            {subOpen && entries.map((e) => (
                              <NavSubLink key={e.key} to={e.to} label={e.label} owner={e.owner} daysLeft={e.daysLeft}
                                icon={`ri-${sl.icon}`} active={isActive(e.to)} onNavigate={closeMobile} />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </>
            )}
          </nav>

          {/* Railed, both footer controls keep their words in the accessibility tree via
              `visually-hidden` and gain a `title`, the same treatment as the nav links. Logout
              in particular must never become an unlabelled icon. */}
          <div className="admin-sidebar-footer">
            <Link
              to="/admin/change-password"
              className="admin-sidebar-logout"
              onClick={closeMobile}
              title={railed ? 'Change password' : undefined}
            >
              <i className="ri-key-2-line" aria-hidden="true" />
              <span className={railed ? 'visually-hidden' : undefined}>Change password</span>
            </Link>
            <button
              type="button"
              className="admin-sidebar-logout"
              onClick={handleLogout}
              title={railed ? 'Logout' : undefined}
            >
              <i className="ri-logout-box-r-line" aria-hidden="true" />
              <span className={railed ? 'visually-hidden' : undefined}>Logout</span>
            </button>
          </div>
        </aside>
      )}

      {/* `admin-content` carries the left offset that clears the fixed sidebar, and it is now
          what gives the agent workspace that offset too. It also sets exactly the min-height
          and surface-subtle background the workspace used to set inline, so moving the
          workspace onto the class changes nothing about how it looks - it only stops the agent
          shell from sitting underneath the rail. The fullscreen route keeps the inline style,
          because it has no sidebar to clear. */}
      <div
        className={`${hasSidebar ? 'admin-content' : ''} flex-grow-1`}
        style={hasSidebar ? undefined : { minHeight: '100vh', background: 'var(--surface-subtle)' }}
      >
        {/* The hamburger is the only way to the nav under 992px, where the sidebar is off-canvas
            and the rail does not apply. The workspace renders it now for that reason: before
            this change those pages had no nav on a phone at all. */}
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
