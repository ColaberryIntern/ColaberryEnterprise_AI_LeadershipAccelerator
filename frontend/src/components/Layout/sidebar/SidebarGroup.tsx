import React from 'react';
import type { NavLink as NavLinkT } from '../adminNav';
import type { NavSubEntry } from '../adminSubNav';
import { linkActiveOn } from '../adminNavResolve';
import { NavItem, NavSubLink } from './NavLinks';

/** One live sub-list of a group, already resolved for this viewer (AdminLayout drops empty ones). */
export interface SidebarSubList { key: string; label: string; icon: string; entries: NavSubEntry[] }
/** One sidebar group as the viewer sees it: its links and its non-empty live sub-lists. */
export interface SidebarGroupData { label: string; links: NavLinkT[]; subs: SidebarSubList[] }

interface Props {
  group: SidebarGroupData;
  collapsed: Record<string, boolean>;
  onToggle: (key: string) => void;
  isActive: (path: string) => boolean;
  pathname: string;
  onNavigate: () => void;
}

/** A collapsible group: header button, its links, then its live sub-lists (each its own expandable node). */
export function SidebarGroup({ group, collapsed, onToggle, isActive, pathname, onNavigate }: Props) {
  const { label } = group;
  const isCollapsed = !!collapsed[label];
  const groupActive = group.links.some((l) => isActive(l.path));
  return (
    <div className="admin-nav-group">
      <button
        type="button"
        className={`admin-nav-group__header${groupActive ? ' has-active' : ''}`}
        onClick={() => onToggle(label)}
        aria-expanded={!isCollapsed}
      >
        <span>{label}</span>
        <i className={`ri-arrow-${isCollapsed ? 'right' : 'down'}-s-line`} aria-hidden="true" />
      </button>
      {!isCollapsed && group.links.map((link) => (
        <NavItem key={link.path} link={link} active={linkActiveOn(link, pathname)} onNavigate={onNavigate} />
      ))}
      {/* C92: a group's LIVE sub-lists, declared in adminNav.ts (`subLists`), one expandable node each (e.g. Interns ->
          Gov Contracts, Agents). Shown only for a holder of the sub-list's section and only when its feed returned rows
          (AdminLayout resolves both). The Campus HQ building renders the same declaration through the same mapping
          (adminSubNav.ts), so the two stay in sync. Collapse keys are `<group>::<source>` (expanded by default). */}
      {!isCollapsed && group.subs.map((sl) => {
        const subOpen = !collapsed[sl.key];
        const subActive = sl.entries.some((e) => isActive(e.to));
        return (
          <div className="admin-nav-group" style={{ marginLeft: 12, marginTop: 2 }} key={sl.key}>
            <button
              type="button"
              className={`admin-nav-group__header${subActive ? ' has-active' : ''}`}
              onClick={() => onToggle(sl.key)}
              aria-expanded={subOpen}
            >
              <span>{sl.label}</span>
              <i className={`ri-arrow-${subOpen ? 'down' : 'right'}-s-line`} aria-hidden="true" />
            </button>
            {subOpen && sl.entries.map((e) => (
              <NavSubLink key={e.key} to={e.to} label={e.label} owner={e.owner} daysLeft={e.daysLeft}
                icon={sl.icon} active={isActive(e.to)} onNavigate={onNavigate} />
            ))}
          </div>
        );
      })}
    </div>
  );
}
