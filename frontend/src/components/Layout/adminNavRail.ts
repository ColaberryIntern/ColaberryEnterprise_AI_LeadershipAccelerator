/**
 * Admin nav rail: which shell an admin route gets, and whether its sidebar is railed.
 *
 * Ali, 2026-12-03: "i would like to make it easier to navigate back to admin. It can show
 * collapses on the left side, but with the ability to expand out."
 *
 * The problem was not a missing sidebar. The admin shell has had a 248px sidebar with
 * collapsible groups and a jump-to search for a long time. What it did not have was any way
 * to reach it from the agent workspace: AdminLayout treated `/admin/agents/*` as "immersive"
 * and did not render the sidebar AT ALL, leaving a single small breadcrumb in the agent
 * page's own topbar as the only route back. So this module is about giving that sidebar back
 * on those pages in a form that does not fight the agent page's own contextual sidebar.
 *
 * Three shells, not two, because the two immersive routes want different things:
 *
 *   normal      - every other admin page. Sidebar, mobile header, safe-mode banner, padding.
 *   workspace   - `/admin/agents/*`. The sidebar comes BACK, railed by default, beside the
 *                 agent page's own sidebar. No container padding, so the agent shell still
 *                 runs to the viewport edges.
 *   fullscreen  - `/admin/intelligence`. Unchanged: no sidebar, no chrome, no padding.
 *
 * `fullscreen` is left exactly as it was deliberately. It has the same "no way back" problem,
 * but it was not what Ali asked about and Intelligence OS is genuinely a full-screen surface,
 * so changing it is a separate call rather than one smuggled in here. Flipping it later is a
 * one-line change to `adminShellKind`.
 *
 * Why this is a module and not inline state in AdminLayout: the rules below are easy to get
 * subtly wrong (a bad JSON blob in localStorage should not blank the nav; the rail must not
 * engage on the fullscreen route, which has no sidebar to rail) and AdminLayout can only be
 * exercised with a DOM. These are pure functions, so they can be pinned by tests directly.
 */

export type AdminShellKind = 'fullscreen' | 'workspace' | 'normal';

/** Collapsed-to-rail preference, remembered separately per shell kind. */
export type RailPrefs = { normal: boolean; workspace: boolean };

export const RAIL_STORAGE_KEY = 'admin.nav.rail.v1';

/**
 * Expanded on ordinary admin pages, railed on the agent workspace.
 *
 * These two defaults are the whole point of keeping two preferences instead of one boolean.
 * Ali picked "everywhere, expanded by default": the mechanism is shared, so no existing admin
 * page changes appearance on the next load, while the workspace - the page that had no nav at
 * all - starts as a rail so it does not suddenly grow a 248px column next to the agent's own
 * sidebar. One shared boolean could not express that, and resetting a remembered choice on
 * every navigation between the two would be worse than either default.
 */
export const RAIL_DEFAULTS: RailPrefs = { normal: false, workspace: true };

/**
 * Which shell a path gets.
 *
 * The two path tests are byte-identical to the `isImmersive` expression they replace
 * (AdminLayout, added 2026-09-21 for /admin/intelligence and extended to the agent pages),
 * so no route changes shell as a side effect of this refactor. Only what each shell RENDERS
 * changed, and only for `workspace`.
 */
export function adminShellKind(pathname: string): AdminShellKind {
  if (pathname === '/admin/intelligence') return 'fullscreen';
  if (pathname.startsWith('/admin/agents/')) return 'workspace';
  return 'normal';
}

/** Does this shell render the admin sidebar at all? */
export function showsSidebar(kind: AdminShellKind): boolean {
  return kind !== 'fullscreen';
}

/**
 * Does this shell render the page chrome (safe-mode banner, content padding)?
 *
 * Only the normal shell. The workspace deliberately keeps zero padding: the agent page draws
 * its own full-bleed two-column shell, and AdminLayout wrapping it in `container-fluid px-4
 * py-4` is exactly the clash a 2026-09-29 fix already had to undo once.
 */
export function showsPageChrome(kind: AdminShellKind): boolean {
  return kind === 'normal';
}

/**
 * Read the stored preference, falling back to the defaults on anything unexpected.
 *
 * Deliberately total: a null, a parse failure, a JSON array, a string, a null field or a
 * number where a boolean belongs all land on the default rather than throwing or producing
 * `undefined`. A corrupt localStorage value must never be able to blank the admin nav, and
 * `typeof null === 'object'` makes the naive version of this check wrong.
 */
export function readRailPrefs(raw: string | null): RailPrefs {
  if (!raw) return RAIL_DEFAULTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return RAIL_DEFAULTS;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return RAIL_DEFAULTS;
  const obj = parsed as Record<string, unknown>;
  return {
    normal: typeof obj.normal === 'boolean' ? obj.normal : RAIL_DEFAULTS.normal,
    workspace: typeof obj.workspace === 'boolean' ? obj.workspace : RAIL_DEFAULTS.workspace,
  };
}

/**
 * Is the sidebar railed right now?
 *
 * Always false for `fullscreen`, which renders no sidebar: a "railed" fullscreen page would
 * put the rail's 56px offset on content that has no rail beside it.
 */
export function isRailed(prefs: RailPrefs, kind: AdminShellKind): boolean {
  if (kind === 'fullscreen') return false;
  return kind === 'workspace' ? prefs.workspace : prefs.normal;
}

/**
 * Flip the preference for the shell the viewer is actually looking at, leaving the other one
 * alone. Returns a new object; never mutates.
 *
 * A toggle on the fullscreen route is a no-op rather than an error, because that route has no
 * toggle to press - this just refuses to record a preference nothing can read back.
 */
export function toggleRail(prefs: RailPrefs, kind: AdminShellKind): RailPrefs {
  if (kind === 'fullscreen') return prefs;
  if (kind === 'workspace') return { ...prefs, workspace: !prefs.workspace };
  return { ...prefs, normal: !prefs.normal };
}
