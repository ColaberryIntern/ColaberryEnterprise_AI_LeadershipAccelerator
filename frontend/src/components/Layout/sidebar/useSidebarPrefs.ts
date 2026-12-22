import { useEffect, useState } from 'react';
import { NAV_GROUPS } from '../adminNav';
import { isRailed, readRailPrefs, toggleRail, RAIL_STORAGE_KEY, type AdminShellKind, type RailPrefs } from '../adminNavRail';

/** Which groups are collapsed, remembered per browser. The key and its JSON shape are unchanged from AdminLayout. */
export const COLLAPSE_KEY = 'admin.nav.collapsed.v1';

/**
 * Group collapse state. Default: every group collapsed except the one holding the current route,
 * which is re-opened whenever the route moves into it. A sub-list's key is `<group>::<source>`.
 */
export function useGroupCollapse(activeGroup: string | null) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSE_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* unreadable or blocked storage: fall through to the default */ }
    const init: Record<string, boolean> = {};
    NAV_GROUPS.forEach((g) => { if (g.label) init[g.label] = true; });
    return init;
  });

  // Keep the active group open as the route changes.
  useEffect(() => {
    if (activeGroup) setCollapsed((c) => (c[activeGroup] ? { ...c, [activeGroup]: false } : c));
  }, [activeGroup]);

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed)); } catch { /* storage blocked: keep in memory only */ }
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
