import React from 'react';
import type { NavLink as NavLinkT } from '../adminNav';
import { linkActiveOn } from '../adminNavResolve';
import { NavItem } from './NavLinks';

/**
 * Railed: the PINNED links only, as glyphs. Deliberately not every link - there are 37 across 10
 * groups, and a 56px column of 37 icons scrolls and reads as noise, which is how icon rails usually
 * fail. The pinned row is already the most-used set and it contains Dashboard, so "back to admin"
 * from the agent workspace is one click, which was the whole ask. Group labels are text with no
 * glyphs of their own, so they cannot be railed at all without inventing 10 icons; they come back
 * the moment the rail expands, along with search.
 */
export function SidebarRail(
  { pinned, fullAdminLinks, pathname, onNavigate }:
  { pinned: NavLinkT[]; fullAdminLinks: ReadonlyArray<NavLinkT>; pathname: string; onNavigate: () => void },
) {
  return (
    <div className="admin-nav-group admin-nav-group--pinned">
      {pinned.map((link) => (
        <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} railed />
      ))}
      {fullAdminLinks.map((link) => (
        <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} railed />
      ))}
    </div>
  );
}

/** Railed, the search BOX cannot fit, but search is the fast path to every link, so the icon stays
 *  as a button that expands the sidebar. Dropping search entirely would make the rail a dead end
 *  for anything outside the pinned links. */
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
