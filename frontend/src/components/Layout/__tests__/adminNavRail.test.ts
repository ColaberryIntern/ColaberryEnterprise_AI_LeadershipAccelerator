import {
  adminShellKind, isRailed, readRailPrefs, showsPageChrome, showsSidebar, toggleRail,
  RAIL_DEFAULTS, RAIL_STORAGE_KEY, type RailPrefs,
} from '../adminNavRail';

/**
 * The admin nav rail's rules (2026-12-03).
 *
 * These live in a module rather than inside AdminLayout so they can be pinned here: the
 * component needs a DOM, and the two defects worth guarding against are both invisible in a
 * render test anyway. One is a corrupt localStorage value blanking the nav. The other is the
 * rail engaging on the fullscreen route, which has no sidebar for the offset to clear.
 */
describe('adminShellKind', () => {
  it('sends the Intelligence OS page to the fullscreen shell', () => {
    expect(adminShellKind('/admin/intelligence')).toBe('fullscreen');
  });

  it('sends an agent workspace page to the workspace shell', () => {
    expect(adminShellKind('/admin/agents/97dfbdf4-0e5b-4d86-b060-f4087b61f311')).toBe('workspace');
  });

  it('sends every other admin page to the normal shell', () => {
    ['/admin/dashboard', '/admin/revenue', '/admin/workforce', '/admin/internship']
      .forEach((p) => expect(adminShellKind(p)).toBe('normal'));
  });

  /**
   * The regression that matters: this function replaced an `isImmersive` boolean, and if its
   * path matching drifted even slightly, a page would silently change shell. So compare it
   * against a literal copy of the expression it replaced, across a spread of real paths.
   */
  it('classifies exactly the paths the old isImmersive flag matched', () => {
    const wasImmersive = (p: string) => p === '/admin/intelligence' || p.startsWith('/admin/agents/');
    [
      '/admin/intelligence', '/admin/intelligence/', '/admin/intelligence-os',
      '/admin/agents/', '/admin/agents/abc', '/admin/agents', '/admin/agent-dashboard',
      '/admin/dashboard', '/admin/agents/abc/extra', '/admin', '/admin/agent-orphans',
    ].forEach((p) => {
      expect(adminShellKind(p) !== 'normal').toBe(wasImmersive(p));
    });
  });

  it('does not treat the agents list path as a workspace, only a page beneath it', () => {
    expect(adminShellKind('/admin/agents')).toBe('normal');
    expect(adminShellKind('/admin/agents/')).toBe('workspace');
  });
});

describe('which shell renders what', () => {
  it('renders the sidebar everywhere except fullscreen', () => {
    expect(showsSidebar('normal')).toBe(true);
    expect(showsSidebar('workspace')).toBe(true);
    expect(showsSidebar('fullscreen')).toBe(false);
  });

  it('renders page chrome only on the normal shell', () => {
    expect(showsPageChrome('normal')).toBe(true);
    expect(showsPageChrome('workspace')).toBe(false);
    expect(showsPageChrome('fullscreen')).toBe(false);
  });

  /** The agent workspace is the whole point: it gets a sidebar but no container padding. */
  it('gives the agent workspace a sidebar without the padding that would clash with it', () => {
    expect(showsSidebar('workspace')).toBe(true);
    expect(showsPageChrome('workspace')).toBe(false);
  });
});

describe('readRailPrefs', () => {
  it('falls back to the defaults when nothing is stored', () => {
    expect(readRailPrefs(null)).toEqual(RAIL_DEFAULTS);
    expect(readRailPrefs('')).toEqual(RAIL_DEFAULTS);
  });

  it('falls back to the defaults rather than throwing on a corrupt value', () => {
    ['{', 'not json', '[]', '[1,2]', 'null', '"a string"', '42', 'true']
      .forEach((raw) => expect(readRailPrefs(raw)).toEqual(RAIL_DEFAULTS));
  });

  /** `typeof null === 'object'`, which is what makes the naive version of this check wrong. */
  it('treats a stored null as absent, not as an object', () => {
    expect(readRailPrefs('null')).toEqual(RAIL_DEFAULTS);
  });

  it('reads a stored preference back', () => {
    expect(readRailPrefs('{"normal":true,"workspace":false}')).toEqual({ normal: true, workspace: false });
  });

  it('fills a missing or wrongly typed field from the defaults', () => {
    expect(readRailPrefs('{"normal":true}')).toEqual({ normal: true, workspace: RAIL_DEFAULTS.workspace });
    expect(readRailPrefs('{"normal":"yes","workspace":1}')).toEqual(RAIL_DEFAULTS);
    expect(readRailPrefs('{"normal":null,"workspace":null}')).toEqual(RAIL_DEFAULTS);
  });

  it('ignores unknown fields instead of carrying them through', () => {
    expect(readRailPrefs('{"normal":true,"workspace":true,"other":"x"}'))
      .toEqual({ normal: true, workspace: true });
  });
});

describe('isRailed', () => {
  /** Ali chose "everywhere, expanded by default", with the workspace railed. */
  it('starts expanded on ordinary admin pages and railed on the agent workspace', () => {
    expect(isRailed(RAIL_DEFAULTS, 'normal')).toBe(false);
    expect(isRailed(RAIL_DEFAULTS, 'workspace')).toBe(true);
  });

  it('is never railed on the fullscreen shell, which renders no sidebar', () => {
    expect(isRailed({ normal: true, workspace: true }, 'fullscreen')).toBe(false);
  });

  it('reads the preference belonging to the shell being viewed', () => {
    const prefs: RailPrefs = { normal: true, workspace: false };
    expect(isRailed(prefs, 'normal')).toBe(true);
    expect(isRailed(prefs, 'workspace')).toBe(false);
  });
});

describe('toggleRail', () => {
  it('flips only the shell being viewed and leaves the other alone', () => {
    expect(toggleRail({ normal: false, workspace: true }, 'normal')).toEqual({ normal: true, workspace: true });
    expect(toggleRail({ normal: false, workspace: true }, 'workspace')).toEqual({ normal: false, workspace: false });
  });

  it('does nothing on the fullscreen shell, which has no toggle', () => {
    const prefs: RailPrefs = { normal: false, workspace: true };
    expect(toggleRail(prefs, 'fullscreen')).toEqual(prefs);
  });

  it('does not mutate the preferences it is given', () => {
    const prefs: RailPrefs = { normal: false, workspace: true };
    toggleRail(prefs, 'normal');
    expect(prefs).toEqual({ normal: false, workspace: true });
  });

  it('survives a round trip through storage, so a collapse is still collapsed next page', () => {
    const next = toggleRail(RAIL_DEFAULTS, 'normal');
    expect(readRailPrefs(JSON.stringify(next))).toEqual({ normal: true, workspace: true });
    expect(isRailed(readRailPrefs(JSON.stringify(next)), 'normal')).toBe(true);
  });

  it('returns to the starting state after two toggles', () => {
    expect(toggleRail(toggleRail(RAIL_DEFAULTS, 'workspace'), 'workspace')).toEqual(RAIL_DEFAULTS);
  });
});

describe('the storage key', () => {
  /** Must not collide with the group accordion's own key, which stores a different shape. */
  it('is not the group collapse key', () => {
    expect(RAIL_STORAGE_KEY).toBe('admin.nav.rail.v1');
    expect(RAIL_STORAGE_KEY).not.toBe('admin.nav.collapsed.v1');
  });
});
