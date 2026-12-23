import { hubFrame, isInAppHref } from '../hubFrame';
import { HUBS, hubTabBar, type Hub, type HubTab, type Viewer } from '../../../../adminOs/hubs';
import identitiesFile from '../../../../adminOs/__fixtures__/accessIdentities.json';
import snapshot from '../../../../adminOs/__fixtures__/accessSnapshot.json';

/**
 * AN2.1: the pure frame a hub draws around its old pages. A fixture hub pins each rule; the real registry and the
 * 32 frozen login types prove the bar offers exactly the sidebar's tabs and never a page the route gate refuses.
 */

const tab = (key: string, label: string, path: string, section: string | undefined, extra: Partial<HubTab> = {}): HubTab =>
  ({ key, label, path, ...(section ? { section } : {}), old: { label, from: path }, ...extra });
const FIX: Hub = { key: 'test', label: 'Test Hub', icon: 'apps-line', group: 'grow', tabs: [
  tab('a', 'Alpha', '/admin/t-alpha', 'sec_a'),
  tab('b', 'Beta', '/admin/t-beta', 'sec_b'),
  tab('n', 'Docs', '/admin/t-docs', 'sec_a', { newTab: true }),
  tab('f', 'Full', '/admin/t-full', undefined, { fullAdmin: true }),
  tab('l', 'Live', '/admin/t-live', 'sec_a', { livePaths: [/^\/admin\/t-alpha\/live\/[^/]+$/] }),
] };
const who = (sections: string[], isFullAdmin = false): Viewer =>
  ({ canSection: (s) => sections.includes(s), isFullAdmin, hasPortalAccount: true });
const ALL = who(['sec_a', 'sec_b'], true);

describe('hubFrame on a fixture hub', () => {
  it.each([
    ['/admin/t-alpha', 'a'], ['/admin/t-beta', 'b'], ['/admin/t-beta/42', 'b'], ['/admin/t-docs', 'n'],
    ['/admin/t-alpha/live/7', 'l'], ['/admin/t-full', 'f'],
  ])('lights the tab the path belongs to: %s -> %s', (path, key) => {
    expect(hubFrame(FIX, path, ALL).activeKey).toBe(key);
  });

  it('a live-list pattern beats the longer prefix it sits under', () => {
    expect(hubFrame(FIX, '/admin/t-alpha/live/7', ALL).activeKey).toBe('l');
    expect(hubFrame(FIX, '/admin/t-alpha/live/7/deeper', ALL).activeKey).toBe('a');
  });

  it('filters tabs by section, so a page the viewer cannot hold is neither drawn nor lit', () => {
    const f = hubFrame(FIX, '/admin/t-beta', who(['sec_a']));
    expect(f.tabs.map((t) => t.key)).toEqual(['a', 'n', 'l']);
    expect(f.activeKey).toBeNull();
  });

  it('draws full-admin tabs for full admins only', () => {
    expect(hubFrame(FIX, '/admin/t-alpha', who(['sec_a', 'sec_b'], false)).tabs.map((t) => t.key)).not.toContain('f');
    expect(hubFrame(FIX, '/admin/t-alpha', ALL).tabs.map((t) => t.key)).toContain('f');
  });

  it('keeps the new-tab flag, and never uses a new-tab tab as the hub crumb\'s landing', () => {
    const docsFirst: Hub = { ...FIX, tabs: [FIX.tabs[2], FIX.tabs[1]] };
    const f = hubFrame(docsFirst, '/admin/t-beta', ALL);
    expect(f.tabs[0]).toMatchObject({ key: 'n', newTab: true });
    expect(f.crumbs).toEqual([{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Test Hub' }, { label: 'Beta' }]);
  });

  it('an unknown child path keeps the frame with no lit tab and a two-step trail', () => {
    for (const path of ['/admin/t-alpha-x', '/admin/elsewhere', '/admin']) {
      const f = hubFrame(FIX, path, ALL);
      expect(f.activeKey).toBeNull();
      expect(f.tabs).toHaveLength(5);
      expect(f.crumbs).toEqual([{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Test Hub' }]);
    }
  });

  it('links the hub crumb to its landing tab only when the viewer is somewhere else in the hub', () => {
    expect(hubFrame(FIX, '/admin/t-beta', ALL).crumbs)
      .toEqual([{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Test Hub', to: '/admin/t-alpha' }, { label: 'Beta' }]);
    expect(hubFrame(FIX, '/admin/t-alpha', ALL).crumbs)
      .toEqual([{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Test Hub' }, { label: 'Alpha' }]);
  });

  it('a viewer with none of the hub\'s sections gets an empty bar, not a crash', () => {
    expect(hubFrame(FIX, '/admin/t-alpha', who([])).tabs).toEqual([]);
  });

  it('is pure: the same inputs give the same frame twice', () => {
    expect(hubFrame(FIX, '/admin/t-beta/42', ALL)).toEqual(hubFrame(FIX, '/admin/t-beta/42', ALL));
  });

  it('tells an in-app path from another site', () => {
    expect(isInAppHref('/admin/x')).toBe(true);
    expect(isInAppHref('//evil.example')).toBe(false);
    expect(isInAppHref('https://example.com')).toBe(false);
  });
});

/** AN2.3: a hub whose middle tab is a live list (like Contracts or Agents): detail pages, no page of its own. */
const LIVE: Hub = { key: 'live', label: 'Live Hub', icon: 'apps-line', group: 'grow', tabs: [
  tab('a', 'Alpha', '/admin/t-alpha', 'sec_a'),
  { key: 'c', label: 'Contracts', section: 'sec_c', live: 'gov', livePaths: [/^\/admin\/t-alpha\/c\/[a-z0-9]+$/], old: { label: 'Contracts', from: 'live:gov' } },
  tab('b', 'Beta', '/admin/t-beta', 'sec_b'),
] };

describe('hubFrame on a live-list tab', () => {
  const all = who(['sec_a', 'sec_b', 'sec_c']);

  it('a detail page of the live list is lit as that tab, in its registry place, and named in the trail', () => {
    const f = hubFrame(LIVE, '/admin/t-alpha/c/7', all);
    expect(f.activeKey).toBe('c');
    expect(f.liveTab).toEqual({ key: 'c', label: 'Contracts', at: 1 });
    expect(f.tabs.map((t) => t.key)).toEqual(['a', 'b']);
    expect(f.crumbs).toEqual([{ label: 'Admin', to: '/admin/dashboard' }, { label: 'Live Hub', to: '/admin/t-alpha' }, { label: 'Contracts' }]);
  });

  it('is never shown to a viewer who does not hold the live list', () => {
    const f = hubFrame(LIVE, '/admin/t-alpha/c/7', who(['sec_a', 'sec_b']));
    expect(f.liveTab).toBeNull();
    expect(f.activeKey).toBeNull();
  });

  it('is not shown on the hub\'s other pages', () => {
    expect(hubFrame(LIVE, '/admin/t-alpha', all).liveTab).toBeNull();
    expect(hubFrame(LIVE, '/admin/t-beta', all).liveTab).toBeNull();
  });

  it('counts its place among the tabs the viewer holds (first when nothing before it is held)', () => {
    expect(hubFrame(LIVE, '/admin/t-alpha/c/7', who(['sec_b', 'sec_c'])).liveTab).toEqual({ key: 'c', label: 'Contracts', at: 0 });
  });
});

interface Identity { id: string; hasPortalAccount: boolean; sections: string[]; isFullAdmin: boolean }
const identities = (identitiesFile as { identities: Identity[] }).identities;
const frozen = snapshot as unknown as { identities: Record<string, { routes: Record<string, string> }> };
const viewerOf = (id: Identity): Viewer =>
  ({ canSection: (s) => id.sections.includes(s), isFullAdmin: id.isFullAdmin, hasPortalAccount: id.hasPortalAccount });

describe('hubFrame on the real registry', () => {
  it('every in-app tab lights itself on its own page for a viewer who holds everything', () => {
    const everything: Viewer = { canSection: () => true, isFullAdmin: true, hasPortalAccount: true };
    for (const hub of HUBS) {
      for (const t of hub.tabs) {
        if (!t.path || !isInAppHref(t.path)) continue;
        expect(`${hub.key}:${hubFrame(hub, t.path, everything).activeKey}`).toBe(`${hub.key}:${t.key}`);
      }
    }
  });

  it('for all 32 login types, the bar is the sidebar\'s tab list and offers no page the route gate denies', () => {
    expect(identities).toHaveLength(32);
    let checked = 0;
    for (const id of identities) {
      const v = viewerOf(id);
      const routes = frozen.identities[id.id].routes;
      for (const hub of HUBS) {
        const bar = hubFrame(hub, '/admin/__none__', v).tabs;
        expect(bar.map((t) => t.key)).toEqual(hubTabBar(hub.key, v).filter((t) => t.href).map((t) => t.key));
        for (const t of bar) {
          const verdict = routes[t.href.split('?')[0]];
          if (verdict === undefined) continue;
          checked += 1;
          expect(`${id.id} ${t.href} ${verdict}`).not.toMatch(/ denied$/);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});
