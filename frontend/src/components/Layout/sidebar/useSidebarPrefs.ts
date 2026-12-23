import { useEffect, useState } from 'react';
import { HUB_GROUPS } from '../../../adminOs/hubs';
import { isRailed, readRailPrefs, toggleRail, RAIL_STORAGE_KEY, type AdminShellKind, type RailPrefs } from '../adminNavRail';

/**
 * Which hub groups (and live lists) are collapsed, remembered per browser (AN1.3). A NEW key: the old sidebar's
 * `admin.nav.collapsed.v1` held collapse state for groups that no longer exist, so it is never read or written here
 * and stays exactly as it was, which is what lets a revert restore the old sidebar with its prefs.
 */
export const GROUP_COLLAPSE_KEY = 'admin.nav.groups.v2';

/** Defaults: every group open except those the registry collapses by default (Settings). Live lists start open. */
export function defaultCollapse(): Record<string, boolean> {
  const init: Record<string, boolean> = {};
  HUB_GROUPS.forEach((g) => { if (g.label) init[g.key] = g.collapsedByDefault; });
  return init;
}

/** A stored value is used only if it is a flat object of booleans; anything else falls back to the defaults. */
export function readCollapse(raw: string | null): Record<string, boolean> {
  if (!raw) return defaultCollapse();
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'boolean')) {
      return { ...defaultCollapse(), ...v };
    }
  } catch { /* corrupt JSON: defaults below */ }
  return defaultCollapse();
}

/** Group collapse state; the group holding the current page is re-opened whenever the route moves into it. */
export function useGroupCollapse(activeGroup: string | null) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try { return readCollapse(localStorage.getItem(GROUP_COLLAPSE_KEY)); } catch { return defaultCollapse(); }
  });

  useEffect(() => {
    if (activeGroup) setCollapsed((c) => (c[activeGroup] ? { ...c, [activeGroup]: false } : c));
  }, [activeGroup]);

  useEffect(() => {
    try { localStorage.setItem(GROUP_COLLAPSE_KEY, JSON.stringify(collapsed)); } catch { /* storage blocked: keep in memory only */ }
  }, [collapsed]);

  const toggleGroup = (key: string) => setCollapsed((c) => ({ ...c, [key]: !c[key] }));
  return { collapsed, toggleGroup };
}

/**
 * The rail preference for this shell (normal or workspace, remembered separately; rules in adminNavRail.ts).
 * localStorage itself can throw, not just hold a bad value (Safari private mode), so reads and writes are guarded.
 */
export function useRailPrefs(shellKind: AdminShellKind) {
  const [railPrefs, setRailPrefs] = useState<RailPrefs>(() => {
    try { return readRailPrefs(localStorage.getItem(RAIL_STORAGE_KEY)); } catch { return readRailPrefs(null); }
  });

  useEffect(() => {
    try { localStorage.setItem(RAIL_STORAGE_KEY, JSON.stringify(railPrefs)); } catch { /* storage blocked: keep in memory only */ }
  }, [railPrefs]);

  /** Expand the rail, or collapse the sidebar back to it, for THIS shell only. */
  const toggleRailed = () => setRailPrefs((p) => toggleRail(p, shellKind));
  return { railed: isRailed(railPrefs, shellKind), toggleRailed };
}
