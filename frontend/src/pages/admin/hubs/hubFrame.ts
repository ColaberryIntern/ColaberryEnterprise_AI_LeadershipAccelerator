import { resolveTab, tabForPath, type Hub, type Viewer, type VisibleTab } from '../../../adminOs/hubs';

/** One breadcrumb step, the shape PageHeader takes. */
export interface Crumb { label: string; to?: string }

/** A tab the frame draws: one with somewhere to go. */
export type FrameTab = VisibleTab & { href: string };

/** What a hub's page frame draws around the old page: the viewer's tabs, the one that is lit, and the trail. */
export interface HubFrame {
  title: string;
  icon: string;
  /** The tabs this viewer may open, in registry order (a tab with no destination is not drawn). */
  tabs: FrameTab[];
  /**
   * AN2.3: the live-list tab the current page belongs to (Contracts, Agents), when it has no page of its own to link
   * to. The bar shows it as the current item, not a link, so a detail page reached from the sidebar's live list
   * still says where it is, at its registry position (`at`: how many linked tabs come before it). Null otherwise.
   */
  liveTab: { key: string; label: string; at: number } | null;
  /** The tab the path belongs to, if the viewer holds it; null on an unknown child path. */
  activeKey: string | null;
  crumbs: Crumb[];
}

/** A destination inside this app (a Link), as opposed to another site (a plain anchor). */
export const isInAppHref = (href: string): boolean => href.startsWith('/') && !href.startsWith('//');

/**
 * The frame of one hub for one viewer at one path (AN2.1). Pure: the same hub, path and viewer always give the
 * same frame. Tabs come from the registry rule itself (adminOs/hubs.ts resolveTab), so the bar offers exactly what
 * the sidebar counts; the lit tab comes from the same path rule the sidebar uses (tabForPath).
 */
export function hubFrame(hub: Hub, pathname: string, who: Viewer): HubFrame {
  const tabs = hub.tabs
    .map((t) => resolveTab(t, who))
    .filter((t): t is FrameTab => !!t && !!t.href);
  const match = tabForPath(hub, pathname);
  const linked = match ? tabs.find((t) => t.key === match.tab.key) ?? null : null;
  const held = match && !linked ? resolveTab(match.tab, who) : null;
  const order = (key: string) => hub.tabs.findIndex((x) => x.key === key);
  const at = match ? tabs.filter((t) => order(t.key) < order(match.tab.key)).length : 0;
  const liveTab = held && !held.href ? { key: held.key, label: held.label, at } : null;
  const here = linked ?? liveTab;
  const landing = tabs.find((t) => !t.newTab && isInAppHref(t.href));
  const crumbs: Crumb[] = [{ label: 'Admin', to: '/admin/dashboard' }];
  if (here) {
    crumbs.push(landing && landing.key !== here.key ? { label: hub.label, to: landing.href } : { label: hub.label });
    if (here.label !== hub.label) crumbs.push({ label: here.label });
  } else {
    crumbs.push({ label: hub.label });
  }
  return { title: hub.label, icon: hub.icon, tabs, liveTab, activeKey: here?.key ?? null, crumbs };
}
