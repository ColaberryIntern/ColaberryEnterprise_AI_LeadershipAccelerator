import React from 'react';
import { NavItem, NavSubLink } from './NavLinks';
import type { SidebarHub, SidebarHubGroup as GroupData } from './sidebarModel';

interface Props {
  group: GroupData;
  collapsed: Record<string, boolean>;
  onToggle: (key: string) => void;
  activeHub: string | null;
  isActive: (path: string) => boolean;
  onNavigate: () => void;
}

/** One hub entry: a link to its first visible tab, then its live lists (Agents, Contracts), each expandable. */
function HubEntry({ hub, active, collapsed, onToggle, isActive, onNavigate }:
  { hub: SidebarHub; active: boolean } & Omit<Props, 'group' | 'activeHub'>) {
  return (
    <>
      {hub.href ? (
        <NavItem link={{ path: hub.href, label: hub.label, icon: hub.icon, newTab: hub.newTab }} active={active} onNavigate={onNavigate} />
      ) : (
        // Kept alive by a live list alone: the viewer may open those entries but no tab with a page of its own.
        <div className={`admin-nav-link admin-nav-link--static${active ? ' active' : ''}`}>
          <i className={`ri-${hub.icon} admin-nav-ricon`} aria-hidden="true" />
          <span>{hub.label}</span>
        </div>
      )}
      {hub.lists.map((sl) => {
        const open = !collapsed[sl.key];
        const listActive = sl.entries.some((e) => isActive(e.to));
        return (
          <div className="admin-nav-group admin-nav-sublist" key={sl.key}>
            <button type="button" className={`admin-nav-group__header${listActive ? ' has-active' : ''}`}
              onClick={() => onToggle(sl.key)} aria-expanded={open}>
              <span>{sl.label}</span>
              <i className={`ri-arrow-${open ? 'down' : 'right'}-s-line`} aria-hidden="true" />
            </button>
            {open && sl.entries.map((e) => (
              <NavSubLink key={e.key} to={e.to} label={e.label} owner={e.owner} daysLeft={e.daysLeft}
                icon={sl.icon} active={isActive(e.to)} onNavigate={onNavigate} />
            ))}
          </div>
        );
      })}
    </>
  );
}

/** A hub group (Grow, Students, Team & AI, Settings): a header button with aria-expanded, then its entries. Home has no header. */
export function SidebarHubGroup({ group, collapsed, onToggle, activeHub, isActive, onNavigate }: Props) {
  const entries = group.hubs.map((hub) => (
    <HubEntry key={hub.key} hub={hub} active={hub.key === activeHub} collapsed={collapsed} onToggle={onToggle}
      isActive={isActive} onNavigate={onNavigate} />
  ));
  if (!group.label) return <div className="admin-nav-group admin-nav-group--home">{entries}</div>;
  const isCollapsed = !!collapsed[group.key];
  const hasActive = group.hubs.some((h) => h.key === activeHub);
  return (
    <div className="admin-nav-group" data-group={group.key}>
      <button type="button" className={`admin-nav-group__header${hasActive ? ' has-active' : ''}`}
        onClick={() => onToggle(group.key)} aria-expanded={!isCollapsed}>
        <span>{group.label}</span>
        <i className={`ri-arrow-${isCollapsed ? 'right' : 'down'}-s-line`} aria-hidden="true" />
      </button>
      {!isCollapsed && entries}
    </div>
  );
}
