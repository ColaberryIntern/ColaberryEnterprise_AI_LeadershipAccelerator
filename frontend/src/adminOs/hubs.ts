import type { NavSubListSource } from '../components/Layout/adminNav';
import { HUBS } from './hubsData';

/**
 * The admin hub registry (Admin Navigation, AN1.2): Home plus 12 hubs in 4 groups, each tab with its path, its
 * section and the old sidebar link it replaces. ONE registry feeds the new sidebar, each hub's tab bar, Jump to,
 * the old-path map and (Release 2) Needs you; `hubs.consistency.test.ts` proves they agree.
 *
 * PRESENTATION ONLY. Section keys stay the only authorization truth: a tab carries the exact section its old link
 * had, a hub shows when the viewer may open any of its tabs, and ProtectedRoute still decides with
 * sectionForPath over adminNav.ts, which stays as the legacy grouping (Campus HQ, the portal bridge allowlist and
 * the Career Prep floor keep reading it). `hubs.snapshot.test.ts` proves every real identity sees exactly the
 * entries it saw before this build, against a snapshot frozen from the base commit.
 */

export type HubGroupKey = 'home' | 'grow' | 'students' | 'team' | 'settings';

export interface NeedsYouLink { key: string; label: string; href?: string }

export interface HubTab {
  key: string;
  label: string;
  /** In-app path or external URL. Absent only for a live list, whose entries come from its feed. */
  path?: string;
  /** The section the old link carried. Absent only for a full-admin tab. */
  section?: string;
  /** Shown by the requireFullAdmin rule (fullAdminNav.ts isFullAdmin), not by a section. */
  fullAdmin?: true;
  newTab?: true;
  /** Shown only with a linked portal account (AuthContext hasPortalAccount). */
  requiresMgmtBridge?: true;
  /** A live list (adminSubNav.ts feed) and the detail routes its entries open. */
  live?: NavSubListSource;
  livePaths?: readonly RegExp[];
  /** Where the tab goes for a viewer without `section` who holds one of these (first held wins). */
  fallbacks?: ReadonlyArray<{ section: string; path: string }>;
  /** Pages with no tab of their own that open inside this tab (highlight only; never access). */
  alsoActiveOn?: readonly string[];
  /** AN3.1: the Needs you row whose queue this tab opens (a key of GET /api/admin/needs-you). The backend's row list and
   *  these keys must match one for one (backend needsYouService.test.ts reads this file). AN3.2: `label` names the
   *  row in the sidebar's Needs you group; `href` lands on the queue itself when it is not the tab's own path. */
  needsYou?: NeedsYouLink;
  /** Extra Jump to words. The old link's label always matches. */
  keywords?: readonly string[];
  /** The sidebar link this tab replaces: its label and its path (`live:<source>` for a live list). */
  old: { label: string; from: string };
}

export interface Hub {
  key: string;
  label: string;
  icon: string;
  group: HubGroupKey;
  /** A hub with its own screen registry (Revenue, Admissions & Ops): referenced, not duplicated here. */
  registry?: 'revenue' | 'admissions_ops';
  tabs: readonly HubTab[];
}

export const HUB_GROUPS: ReadonlyArray<{ key: HubGroupKey; label: string | null; collapsedByDefault: boolean }> = [
  { key: 'home', label: null, collapsedByDefault: false },
  { key: 'grow', label: 'Grow', collapsedByDefault: false },
  { key: 'students', label: 'Students', collapsedByDefault: false },
  { key: 'team', label: 'Team & AI', collapsedByDefault: false },
  { key: 'settings', label: 'Settings', collapsedByDefault: true },
];

export { HUBS };

export interface Viewer {
  canSection: (section: string) => boolean;
  isFullAdmin: boolean;
  hasPortalAccount: boolean;
}

/** A tab as this viewer gets it: `href` is where it opens (a fallback may swap path and section), null for a live list. */
export interface VisibleTab extends HubTab { href: string | null }
export interface VisibleHub extends Omit<Hub, 'tabs'> { tabs: VisibleTab[]; href: string | null }

/**
 * THE RULE for one tab: the viewer gets it (with where it opens) or null. visibleHubs and View as (portal/viewAsAccess.ts)
 * both call this, so the sidebar and the panel describing it cannot disagree.
 */
export function resolveTab(tab: HubTab, who: Viewer): VisibleTab | null {
  if (tab.requiresMgmtBridge && !who.hasPortalAccount) return null;
  if (tab.fullAdmin) return who.isFullAdmin ? { ...tab, href: tab.path ?? null } : null;
  if (tab.section && who.canSection(tab.section)) return { ...tab, href: tab.path ?? null };
  const fb = (tab.fallbacks ?? []).find((f) => who.canSection(f.section));
  return fb ? { ...tab, path: fb.path, section: fb.section, href: fb.path } : null;
}

/** The hubs this viewer sees, in sidebar order, each with only the tabs they may open. A hub with none is dropped. */
export function visibleHubs(who: Viewer): VisibleHub[] {
  return HUBS.map((hub) => {
    const tabs = hub.tabs.map((t) => resolveTab(t, who)).filter((t): t is VisibleTab => !!t);
    const landing = tabs.find((t) => t.href && !t.newTab);
    return { ...hub, tabs, href: landing?.href ?? null };
  }).filter((h) => h.tabs.length > 0);
}

/** The tab bar of one hub for this viewer (the same tabs the sidebar entry counts). */
export function hubTabBar(hubKey: string, who: Viewer): VisibleTab[] {
  return visibleHubs(who).find((h) => h.key === hubKey)?.tabs ?? [];
}

const under = (pathname: string, p: string) => pathname === p || pathname.startsWith(p + '/');

/**
 * The hub and tab a pathname belongs to, or null (an account page such as /admin/change-password, or an unknown
 * path). A live list's detail pattern beats any prefix; otherwise the longest `/`-delimited prefix wins, over each
 * tab's own path and its alsoActiveOn pages.
 */
export function hubForPath(pathname: string): { hub: Hub; tab: HubTab } | null {
  let best: { hub: Hub; tab: HubTab } | null = null;
  let bestLen = 0;
  for (const hub of HUBS) {
    const m = tabForPath(hub, pathname);
    if (!m) continue;
    if (m.strength === Infinity) return { hub, tab: m.tab };
    if (m.strength > bestLen) { best = { hub, tab: m.tab }; bestLen = m.strength; }
  }
  return best;
}

/**
 * The tab of ONE hub a pathname belongs to, by the same rule as hubForPath: a live list's detail pattern wins outright
 * (strength Infinity), otherwise the longest matching prefix (strength = its length), first tab on a tie.
 * The hub page frame (pages/admin/hubs/hubFrame.ts) uses it to light the active tab.
 */
export function tabForPath(hub: Hub, pathname: string): { tab: HubTab; strength: number } | null {
  let best: { tab: HubTab; strength: number } | null = null;
  for (const tab of hub.tabs) {
    if ((tab.livePaths ?? []).some((re) => re.test(pathname))) return { tab, strength: Infinity };
    const own = tab.path && tab.path.startsWith('/admin') ? [tab.path] : [];
    for (const p of [...own, ...(tab.fallbacks ?? []).map((f) => f.path), ...(tab.alsoActiveOn ?? [])]) {
      if (under(pathname, p) && p.length > (best?.strength ?? 0)) best = { tab, strength: p.length };
    }
  }
  return best;
}

/** Every new home of an old sidebar link with this label (two old links were both called "Agents"). */
export function oldLinkHome(label: string): Array<{ hub: Hub; tab: HubTab }> {
  return HUBS.flatMap((hub) => hub.tabs.filter((t) => t.old.label === label).map((tab) => ({ hub, tab })));
}

export interface JumpEntry { hubKey: string; tabKey: string; label: string; words: string[]; href: string; newTab: boolean }

/** Jump to: one entry per tab the viewer may open that has a destination, matched on its label, its old name and keywords. */
export function jumpIndex(who: Viewer): JumpEntry[] {
  return visibleHubs(who).flatMap((hub) => hub.tabs.filter((t) => t.href).map((t) => ({
    hubKey: hub.key, tabKey: t.key, label: `${hub.label} > ${t.label}`,
    words: [t.label, t.old.label, ...(t.keywords ?? [])].map((w) => w.toLowerCase()),
    href: t.href as string, newTab: !!t.newTab,
  })));
}
