import { HUBS, resolveTab, type Hub, type HubTab } from '../../adminOs/hubs';

/**
 * AF12.18 - what the person you are viewing as can reach in the admin sidebar.
 *
 * ## Why this exists
 *
 * Ali, 2026-11-22, from a campus screenshot: a builder "should be able to open Marketing but can't". Her access was
 * never broken. What he could not do was SEE her access, so a withheld bridge read as a missing grant and cost a
 * round trip and a false alarm that a builder had lost her section.
 *
 * ## AN1.4: it describes the hub sidebar
 *
 * The admin sidebar is drawn from the hub registry (adminOs/hubs.ts) since AN1.3, so this panel describes hubs:
 * Home plus up to 12 entries, each with the tabs the badge opens. It no longer restates the access rule: it calls
 * the registry's own `resolveTab`, the function the sidebar uses, so the two cannot disagree. `viewAsAccess.test.ts`
 * proves that for every identity in the frozen access snapshot.
 *
 * ## Why there are three answers and not two
 *
 * A live list's entries (the Agents and Contracts lists) are row scoped on the server, so holding its section is
 * necessary and not sufficient: whether anything appears under it depends on which rows are hers. A hub reached ONLY
 * through such a list is its own state, `via_list`, and the panel says what it depends on. Collapsing it into a
 * boolean would either hide a node she is entitled to or promise one that may be empty.
 *
 * ## Read only, and no route anywhere
 *
 * This describes access; it never opens it. There is deliberately no href in the result: the management bridge stays
 * refused during view-as for the reason in `mgmtBridgeGate.ts`, and a panel that explained the refusal while offering
 * a way around it would be worth less than no panel. Pure, so the answer is assertable without a browser or a session.
 */

/** How the viewer reaches a hub of the sidebar. */
export type ViewAsReach = 'open' | 'via_list' | 'withheld';

/** One hub as this viewer would find it. */
export interface ViewAsArea {
  key: string;
  label: string;
  /** The sections any of its tabs needs ('full admin' for a tab only a full administrator gets). */
  sections: readonly string[];
  reach: ViewAsReach;
  /** Tab labels the badge opens. */
  pages: readonly string[];
  /** Of `pages`, those that also need a linked staff portal account (AI Training), when that is not known. */
  conditionalPages: readonly string[];
  /** Tab labels the badge does not open. */
  withheldPages: readonly string[];
  /** Live list labels whose section they hold. Entries under each are row scoped on the server. */
  lists: readonly string[];
}

export interface ViewAsAccess {
  areas: readonly ViewAsArea[];
  openCount: number;
  viaListCount: number;
  withheldCount: number;
}

/** What else, besides the sections, decides a tab. Unknown portal account = such tabs count as open and are flagged. */
export interface ViewAsWho { isFullAdmin?: boolean; hasPortalAccount?: boolean }

const sectionOf = (t: HubTab): string => t.section ?? 'full admin';

/**
 * What the holder of `sections` would find in the admin sidebar.
 *
 * `sections` is the list `GET /api/portal/mgmt/status` returns for whoever's token the request carried. In a view-as
 * tab that is the VIEWED person, which is the whole reason this is useful: nothing here is inferred from the admin's
 * own session.
 */
export function viewAsAccess(sections: readonly string[], who: ViewAsWho = {}, hubs: readonly Hub[] = HUBS): ViewAsAccess {
  const held = new Set(sections);
  const viewer = { canSection: (s: string) => held.has(s), isFullAdmin: !!who.isFullAdmin, hasPortalAccount: who.hasPortalAccount ?? true };

  const areas: ViewAsArea[] = hubs.map((h) => {
    const pagesTabs = h.tabs.filter((t) => !t.live);
    const open = pagesTabs.filter((t) => resolveTab(t, viewer));
    const lists = h.tabs.filter((t) => t.live && resolveTab(t, viewer)).map((t) => t.label);
    const reach: ViewAsReach = open.length > 0 ? 'open' : lists.length > 0 ? 'via_list' : 'withheld';
    return {
      key: h.key,
      label: h.label,
      sections: [...new Set(h.tabs.map(sectionOf))],
      reach,
      pages: open.map((t) => t.label),
      conditionalPages: who.hasPortalAccount === undefined ? open.filter((t) => t.requiresMgmtBridge).map((t) => t.label) : [],
      withheldPages: pagesTabs.filter((t) => !open.includes(t)).map((t) => t.label),
      lists,
    };
  });

  return {
    areas,
    openCount: areas.filter((a) => a.reach === 'open').length,
    viaListCount: areas.filter((a) => a.reach === 'via_list').length,
    withheldCount: areas.filter((a) => a.reach === 'withheld').length,
  };
}

/** One line for the top of the panel: how much of the sidebar this badge opens, counted. */
export function viewAsSummary(a: ViewAsAccess): string {
  const total = a.areas.length;
  const reach = a.openCount + a.viaListCount;
  if (reach === 0) return `No admin areas. All ${total} are withheld.`;
  const via = a.viaListCount > 0 ? `, ${a.viaListCount} of them only through a list` : '';
  return `${reach} of ${total} admin areas${via}.`;
}
