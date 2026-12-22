import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { NAV_GROUPS, type NavLink as NavLinkT } from '../adminNav';
import { linkActiveOn } from '../adminNavResolve';
import type { AdminShellKind } from '../adminNavRail';
import { backTitle } from '../adminBackNav';
import { fallbackNotice, type MeFallback } from '../../../contexts/adminSectionAccess';
import { NavItem } from './NavLinks';
import { SidebarGroup, type SidebarGroupData } from './SidebarGroup';
import { SidebarRail, RailSearchButton } from './SidebarRail';
import { useGroupCollapse } from './useSidebarPrefs';

export interface AdminSidebarProps {
  pathname: string;
  shellKind: AdminShellKind;
  railed: boolean;
  /** The MOBILE off-canvas drawer (under 992px); unrelated to the desktop rail. */
  mobileOpen: boolean;
  backAvailable: boolean;
  /** The viewer's resolved nav: AdminLayout owns access and data, this component only draws it. */
  pinned: NavLinkT[];
  fullAdminLinks: ReadonlyArray<NavLinkT>;
  groups: SidebarGroupData[];
  searchResults: NavLinkT[] | null;
  query: string;
  meFallback: MeFallback;
  onQuery: (q: string) => void;
  onBack: () => void;
  onToggleRail: () => void;
  onNavigate: () => void;
  onLogout: () => void;
  onRetryMe: () => void;
}

/** The admin sidebar: brand row, search, permissions notice, pinned links, groups and footer. */
export function AdminSidebar(p: AdminSidebarProps) {
  const { pathname, railed, onNavigate } = p;
  const isActive = (path: string) => pathname === path || pathname.startsWith(path + '/');
  // Which group contains the active route, so it auto-expands. Read from every NAV_GROUPS entry, not only the
  // viewer's, exactly as before the split (it feeds the remembered collapse state). Depends on the pathname
  // string (not the isActive closure) so it recomputes on navigation without the react-hooks deps lint.
  const activeGroup = useMemo(
    () => NAV_GROUPS.find((g) => g.links.some((l) => isActive(l.path)))?.label ?? null,
    [pathname],
  );
  const { collapsed, toggleGroup } = useGroupCollapse(activeGroup);

  return (
    <aside
      id="admin-sidebar"
      className={`admin-sidebar${p.mobileOpen ? ' open' : ''}${railed ? ' admin-sidebar--rail' : ''}`}
      role="navigation"
      aria-label="Admin navigation"
    >
      {/* No brand mark on the workspace shell, at either width: the agent page's own sidebar already draws
          the admin lockup, and two Colaberry marks a rail apart is the doubled brand R1 removed. */}
      <div className="admin-sidebar-brand">
        {/* Ali, 2026-12-03: "there should be a back button so you can go back to the page you came from."
            Icon-only at both widths; the accessible name comes from aria-label. Disabled rather than hidden at
            the first history entry, where navigate(-1) would leave the admin console altogether. */}
        <button
          type="button"
          className="admin-back-btn"
          onClick={p.onBack}
          disabled={!p.backAvailable}
          aria-label={backTitle(p.backAvailable)}
          title={backTitle(p.backAvailable)}
        >
          <i className="ri-arrow-left-line" aria-hidden="true" />
        </button>
        {p.shellKind !== 'workspace' && (
          <img src="/colaberry-icon.png" alt="" width="30" height="30" className="logo-light" />
        )}
        {!railed && p.shellKind !== 'workspace' && (
          <span className="admin-sidebar-brand__name">Colaberry Admin</span>
        )}
        {/* The rail's expand/collapse control, in the brand row so it sits in the same place at both widths.
            aria-expanded + aria-controls because it discloses the nav region, and the name says which way it
            goes. Hidden under 992px, where the hamburger drives an off-canvas drawer (admin-shell.css). */}
        <button
          type="button"
          className="admin-rail-toggle"
          onClick={p.onToggleRail}
          aria-expanded={!railed}
          aria-controls="admin-sidebar"
          aria-label={railed ? 'Expand navigation' : 'Collapse navigation'}
          title={railed ? 'Expand navigation' : 'Collapse navigation'}
        >
          <i className={railed ? 'ri-menu-unfold-line' : 'ri-menu-fold-line'} aria-hidden="true" />
        </button>
      </div>

      {railed ? (
        <RailSearchButton onExpand={p.onToggleRail} />
      ) : (
        <div className="admin-nav-search">
          <i className="ri-search-line" aria-hidden="true" />
          <input
            type="search"
            className="admin-nav-search__input"
            placeholder="Jump to…"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            aria-label="Search navigation"
          />
        </div>
      )}

      {/* Never degrade quietly. When /me could not be resolved the menu on screen is a guess (every link, or
          the last confirmed one), and saying which is the difference between a fallback and a silent deny-all.
          Railed, there is no room for the sentence, so the glyph expands the rail to show it. */}
      {p.meFallback && (railed ? (
        <div className="admin-nav-fallback admin-nav-fallback--rail">
          <button
            type="button"
            className="admin-nav-fallback__glyph"
            onClick={p.onToggleRail}
            aria-label="Permissions unconfirmed. Expand navigation for details."
            title="Permissions unconfirmed"
          >
            <i className="ri-error-warning-line" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="admin-nav-fallback" role="status">
          <span className="admin-nav-fallback__text">{fallbackNotice(p.meFallback)}</span>
          <button type="button" className="admin-nav-fallback__retry" onClick={p.onRetryMe}>
            Retry
          </button>
        </div>
      ))}

      <nav className="admin-nav-section">
        {railed ? (
          <SidebarRail pinned={p.pinned} fullAdminLinks={p.fullAdminLinks} pathname={pathname} onNavigate={onNavigate} />
        ) : p.searchResults ? (
          <div className="admin-nav-group">
            {p.searchResults.length === 0 && (
              <div className="admin-nav-empty">No matches</div>
            )}
            {p.searchResults.map((link) => (
              <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} />
            ))}
          </div>
        ) : (
          <>
            <div className="admin-nav-group admin-nav-group--pinned">
              {p.pinned.map((link) => (
                <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} />
              ))}
              {p.fullAdminLinks.map((link) => (
                <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} />
              ))}
            </div>
            {p.groups.map((group) => (
              <SidebarGroup key={group.label} group={group} collapsed={collapsed} onToggle={toggleGroup}
                isActive={isActive} pathname={pathname} onNavigate={onNavigate} />
            ))}
          </>
        )}
      </nav>

      {/* Railed, both footer controls keep their words in the accessibility tree via `visually-hidden` and gain
          a `title`, the same treatment as the nav links. Logout must never become an unlabelled icon. */}
      <div className="admin-sidebar-footer">
        <Link
          to="/admin/change-password"
          className="admin-sidebar-logout"
          onClick={onNavigate}
          title={railed ? 'Change password' : undefined}
        >
          <i className="ri-key-2-line" aria-hidden="true" />
          <span className={railed ? 'visually-hidden' : undefined}>Change password</span>
        </Link>
        <button
          type="button"
          className="admin-sidebar-logout"
          onClick={p.onLogout}
          title={railed ? 'Logout' : undefined}
        >
          <i className="ri-logout-box-r-line" aria-hidden="true" />
          <span className={railed ? 'visually-hidden' : undefined}>Logout</span>
        </button>
      </div>
    </aside>
  );
}
