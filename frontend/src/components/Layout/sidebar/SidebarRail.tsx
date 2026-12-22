import React from 'react';
import { NavItem } from './NavLinks';
import type { SidebarHubGroup } from './sidebarModel';

/**
 * Railed: one glyph per hub entry (Home plus at most 12), in sidebar order, with group headers dropped. Thirteen
 * icons fit a 56px column without scrolling, which the old 37-link rail could not, so the rail now reaches every
 * entry instead of only the pinned links. Each glyph keeps its name (visually hidden text plus a title).
 */
export function SidebarRail(
  { groups, activeHub, onNavigate }: { groups: SidebarHubGroup[]; activeHub: string | null; onNavigate: () => void },
) {
  return (
    <div className="admin-nav-group admin-nav-group--pinned">
      {groups.flatMap((g) => g.hubs).filter((h) => h.href).map((h) => (
        <NavItem key={h.key} link={{ path: h.href as string, label: h.label, icon: h.icon, newTab: h.newTab }}
          active={h.key === activeHub} onNavigate={onNavigate} railed />
      ))}
    </div>
  );
}

/** Railed, the search BOX cannot fit, but search is the fast path to every tab, so the icon stays
 *  as a button that expands the sidebar. Dropping search entirely would make the rail a dead end. */
export function RailSearchButton({ onExpand }: { onExpand: () => void }) {
  return (
    <div className="admin-nav-search admin-nav-search--rail">
      <button
        type="button"
        className="admin-rail-search-btn"
        onClick={onExpand}
        aria-label="Expand navigation to search"
        title="Search navigation"
      >
        <i className="ri-search-line" aria-hidden="true" />
      </button>
    </div>
  );
}
