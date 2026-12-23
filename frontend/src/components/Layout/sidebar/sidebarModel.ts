import { HUB_GROUPS, HUBS, visibleHubs, jumpIndex, hubForPath, type HubGroupKey, type JumpEntry, type Viewer } from '../../../adminOs/hubs';
import type { NavSubListSource } from '../adminNav';
import type { NavSubEntry } from '../adminSubNav';

/**
 * The new sidebar as the viewer sees it (AN1.3), built from the hub registry only (adminOs/hubs.ts). Pure, so the
 * per-identity and active-state tests run without the fetching hooks.
 *
 * A live tab (the Agents and Contracts lists) shows only when its feed returned rows, exactly as the old sub-lists
 * did; a hub left with nothing at all is dropped, and a hub kept alive by a live list alone has no link of its own.
 */

/** `inactive`: rows the list keeps out of its main entries (closed or unstaffed gov contracts), drawn under a
 *  collapsed "Inactive" toggle. A list with only inactive rows still shows, so they stay reachable. */
export interface SidebarLiveList { key: string; label: string; icon: string; entries: NavSubEntry[]; inactive: NavSubEntry[] }
export interface SidebarHub { key: string; label: string; icon: string; href: string | null; newTab: boolean; lists: SidebarLiveList[] }
export interface SidebarHubGroup { key: HubGroupKey; label: string | null; hubs: SidebarHub[] }

export function sidebarHubGroups(
  who: Viewer,
  liveEntries: (source: NavSubListSource) => NavSubEntry[],
  inactiveEntries: (source: NavSubListSource) => NavSubEntry[] = () => [],
): SidebarHubGroup[] {
  const hubs = visibleHubs(who).map((h) => {
    const lists = h.tabs.filter((t) => t.live).map((t) => ({
      key: `${h.key}::${t.live}`, label: t.label, icon: `ri-${h.icon}`,
      entries: liveEntries(t.live as NavSubListSource), inactive: inactiveEntries(t.live as NavSubListSource),
    })).filter((l) => l.entries.length > 0 || l.inactive.length > 0);
    const linked = h.tabs.filter((t) => !t.live && t.href);
    const first = linked.find((t) => !t.newTab) ?? linked[0];
    if (!first && lists.length === 0) return null;
    return { key: h.key, label: h.label, icon: h.icon, group: h.group, href: first?.href ?? null, newTab: !!first?.newTab, lists };
  }).filter((h): h is SidebarHub & { group: HubGroupKey } => !!h);
  return HUB_GROUPS.map((g) => ({ key: g.key, label: g.label, hubs: hubs.filter((h) => h.group === g.key) }))
    .filter((g) => g.hubs.length > 0);
}

/** Jump to results: tab names, old link names ("Refunds", "Inbox COS") and hub names, for the tabs the viewer may open. */
export function jumpResults(who: Viewer, query: string): JumpEntry[] | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return jumpIndex(who).filter((e) => e.label.toLowerCase().includes(q) || e.words.some((w) => w.includes(q)));
}

/** The hub (and its group) the current page belongs to, so its entry is marked and its group opens. */
export function activeHubOf(pathname: string): { hub: string; tab: string; group: HubGroupKey } | null {
  const r = hubForPath(pathname);
  return r ? { hub: r.hub.key, tab: r.tab.key, group: r.hub.group } : null;
}

/** The icon a Jump to result shows: its hub's. */
export function hubIcon(hubKey: string): string {
  return HUBS.find((h) => h.key === hubKey)?.icon ?? 'arrow-right-line';
}
