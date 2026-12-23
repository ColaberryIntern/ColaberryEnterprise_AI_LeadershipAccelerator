import { visibleHubs, type HubGroupKey, type Viewer } from './hubs';

/**
 * Needs you (Admin Navigation, AN3.2): the rows of GET /api/admin/needs-you joined to the hub registry, so every row
 * label, link and badge position comes from hubs.ts (a tab's `needsYou`) and nothing is listed twice. Pure, so the
 * sidebar, the rail and each hub's tab bar read one answer and the tests run without a DOM.
 *
 * The server decides which rows a viewer gets (needsYouService.ts, the same gate as each queue's own route). This side
 * only drops a row whose tab the viewer cannot open, which hubs.consistency.test.ts proves never happens for a real
 * identity, so a mismatch shows as a missing row, never as a link to a refused page.
 */

/** One row as the endpoint returns it: a count, or null when that queue could not be counted just now. */
export type NeedsYouApiRow =
  | { key: string; count: number }
  | { key: string; count: null; unavailable: true; errorClass: string };

export interface NeedsYouLinkRow {
  key: string;
  label: string;
  href: string;
  hubKey: string;
  tabKey: string;
  group: HubGroupKey;
}

export interface NeedsYouItem extends NeedsYouLinkRow { count: number | null }

export interface NeedsYouView {
  /** Rows to list: count above 0 or unknown (null), highest first, unknown last, then registry order. */
  items: NeedsYouItem[];
  /** Sum of the known counts (the rail and the group header show it). */
  total: number;
  /** Every row this viewer gets counted 0. */
  allClear: boolean;
  /** Badge per hub entry, per `hub/tab` and per group: known counts only, and only when above 0. */
  byHub: Record<string, number>;
  byTab: Record<string, number>;
  byGroup: Partial<Record<HubGroupKey, number>>;
}

/** The sidebar lists the five biggest rows; the rest sit behind "Show N more". */
export const NEEDS_YOU_TOP = 5;

/** The Needs you rows this viewer could reach, in registry order: label from the tab's `needsYou`, link to its queue. */
export function needsYouLinks(who: Viewer): NeedsYouLinkRow[] {
  return visibleHubs(who).flatMap((hub) => hub.tabs.filter((t) => t.needsYou && t.href).map((t) => ({
    key: t.needsYou!.key, label: t.needsYou!.label, href: t.needsYou!.href ?? (t.href as string),
    hubKey: hub.key, tabKey: t.key, group: hub.group,
  })));
}

/** Drops anything that is not a row the endpoint can send, so a bad payload hides the group instead of breaking it. */
export function parseNeedsYouRows(body: unknown): NeedsYouApiRow[] | null {
  const rows = (body as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) return null;
  return rows.filter((r): r is NeedsYouApiRow => !!r && typeof r === 'object'
    && typeof (r as { key?: unknown }).key === 'string'
    && ((r as { count?: unknown }).count === null
      || (Number.isInteger((r as { count?: unknown }).count) && ((r as { count: number }).count >= 0))));
}

/**
 * The view, or null when there is nothing to draw: not loaded yet, the load failed, or this viewer gets no rows at
 * all (an intern with none of the queues). Null hides the group, the rail button and every badge.
 */
export function needsYouView(rows: NeedsYouApiRow[] | null, who: Viewer): NeedsYouView | null {
  if (!rows) return null;
  const counts = new Map(rows.map((r) => [r.key, r.count]));
  const joined: NeedsYouItem[] = needsYouLinks(who).filter((l) => counts.has(l.key))
    .map((l) => ({ ...l, count: counts.get(l.key) as number | null }));
  if (joined.length === 0) return null;
  const order = new Map(joined.map((r, i) => [r.key, i]));
  const items = joined.filter((r) => r.count === null || r.count > 0).sort((a, b) => {
    if (a.count === null || b.count === null) return a.count === b.count ? 0 : a.count === null ? 1 : -1;
    return b.count - a.count || (order.get(a.key) as number) - (order.get(b.key) as number);
  });
  const byHub: Record<string, number> = {};
  const byTab: Record<string, number> = {};
  const byGroup: Partial<Record<HubGroupKey, number>> = {};
  let total = 0;
  for (const r of joined) {
    if (!r.count) continue;
    total += r.count;
    byHub[r.hubKey] = (byHub[r.hubKey] ?? 0) + r.count;
    byTab[`${r.hubKey}/${r.tabKey}`] = (byTab[`${r.hubKey}/${r.tabKey}`] ?? 0) + r.count;
    byGroup[r.group] = (byGroup[r.group] ?? 0) + r.count;
  }
  return { items, total, allClear: joined.every((r) => r.count === 0), byHub, byTab, byGroup };
}

/** What a screen reader hears for a badge: "12 need you". */
export function needsYouSpoken(count: number): string {
  return `${count} need you`;
}
