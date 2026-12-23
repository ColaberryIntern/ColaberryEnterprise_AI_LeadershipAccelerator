import React from 'react';
import { NavItem, NavSubLink } from './NavLinks';
import { NeedsYouBadge } from './NeedsYou';
import type { SidebarHub, SidebarHubGroup as GroupData } from './sidebarModel';
import type { NeedsYouView } from '../../../adminOs/needsYou';

interface Props {
  group: GroupData;
  collapsed: Record<string, boolean>;
  onToggle: (key: string) => void;
  activeHub: string | null;
  isActive: (path: string) => boolean;
  onNavigate: () => void;
  /** AN3.2: Needs you counts, for the purple badges on hub entries and collapsed group headers (null: none). */
  needsYou?: NeedsYouView | null;
}

/** One hub entry: a link to its first visible tab, then its live lists (Agents, Contracts), each expandable. */
function HubEntry({ hub, active, collapsed, onToggle, isActive, onNavigate, needsYou }:
  { hub: SidebarHub; active: boolean } & Omit<Props, 'group' | 'activeHub'>) {
  return (
    <>
      {hub.href ? (
        <NavItem link={{ path: hub.href, label: hub.label, icon: hub.icon, newTab: hub.newTab }} active={active} onNavigate={onNavigate}
          badge={needsYou?.byHub[hub.key]} />
      ) : (
        // Kept alive by a live list alone: the viewer may open those entries but no tab with a page of its own.
        <div className={`admin-nav-link admin-nav-link--static${active ? ' active' : ''}`}>
          <i className={`ri-${hub.icon} admin-nav-ricon`} aria-hidden="true" />
          <span>{hub.label}</span>
        </div>
      )}
      {hub.lists.map((sl) => {
        // The list header collapses the whole list, active and inactive rows together (Ali, 2026-12-23).
        const open = !collapsed[sl.key];
        const listActive = [...sl.entries, ...sl.inactive].some((e) => isActive(e.to));
        // The Inactive toggle starts CLOSED. Its key stores "shown" (true = shown), so the toggle's flip of a
        // missing key opens it; it also opens itself while the current page is one of its rows.
        const inactiveKey = `${sl.key}::inactive-shown`;
        const inactiveActive = sl.inactive.some((e) => isActive(e.to));
        const showInactive = !!collapsed[inactiveKey] || inactiveActive;
        return (
          <div className="admin-nav-group admin-nav-sublist" key={sl.key} data-list={sl.key}>
            <button type="button" className={`admin-nav-group__header${listActive ? ' has-active' : ''}`}
              onClick={() => onToggle(sl.key)} aria-expanded={open}
              aria-label={`${sl.label}, ${sl.entries.length} active${sl.inactive.length ? `, ${sl.inactive.length} inactive` : ''}`}>
              <span>{sl.label} <span className="admin-nav-sublist__count" aria-hidden="true">{sl.entries.length}</span></span>
              <i className={`ri-arrow-${open ? 'down' : 'right'}-s-line`} aria-hidden="true" />
            </button>
            {open && sl.entries.map((e) => (
              <NavSubLink key={e.key} to={e.to} label={e.label} owner={e.owner} daysLeft={e.daysLeft}
                icon={sl.icon} active={isActive(e.to)} onNavigate={onNavigate} />
            ))}
            {open && sl.inactive.length > 0 && (
              <div className="admin-nav-sublist__inactive" data-testid="nav-inactive">
                <button type="button" className={`admin-nav-group__header admin-nav-sublist__inactive-toggle${inactiveActive ? ' has-active' : ''}`}
                  onClick={() => onToggle(inactiveKey)} aria-expanded={showInactive}>
                  <span>Inactive ({sl.inactive.length})</span>
                  <i className={`ri-arrow-${showInactive ? 'down' : 'right'}-s-line`} aria-hidden="true" />
                </button>
                {showInactive && sl.inactive.map((e) => (
                  <NavSubLink key={e.key} to={e.to} label={e.label} owner={e.owner}
                    icon={sl.icon} active={isActive(e.to)} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

/** A hub group (Grow, Students, Team & AI, Settings): a header button with aria-expanded, then its entries. Home has no header. */
export function SidebarHubGroup({ group, collapsed, onToggle, activeHub, isActive, onNavigate, needsYou }: Props) {
  const entries = group.hubs.map((hub) => (
    <HubEntry key={hub.key} hub={hub} active={hub.key === activeHub} collapsed={collapsed} onToggle={onToggle}
      isActive={isActive} onNavigate={onNavigate} needsYou={needsYou} />
  ));
  if (!group.label) return <div className="admin-nav-group admin-nav-group--home">{entries}</div>;
  const isCollapsed = !!collapsed[group.key];
  const hasActive = group.hubs.some((h) => h.key === activeHub);
  return (
    <div className="admin-nav-group" data-group={group.key}>
      <button type="button" className={`admin-nav-group__header${hasActive ? ' has-active' : ''}`}
        onClick={() => onToggle(group.key)} aria-expanded={!isCollapsed}>
        {/* Collapsed, the group still says something inside it waits on the viewer (a soft badge). */}
        <span>{group.label}{isCollapsed && <NeedsYouBadge count={needsYou?.byGroup[group.key] ?? 0} soft />}</span>
        <i className={`ri-arrow-${isCollapsed ? 'right' : 'down'}-s-line`} aria-hidden="true" />
      </button>
      {!isCollapsed && entries}
    </div>
  );
}
