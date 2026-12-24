import { HUBS, visibleHubs, hubTabBar, jumpIndex, hubForPath, oldLinkHome, type Viewer } from '../hubs';
import { needsYouLinks } from '../needsYou';

/**
 * AN1.2 consistency: the sidebar entry list, each hub's tab bar, the Jump to index and hubForPath are four views
 * of ONE table (hubsData.ts). Each assertion rebuilds its view straight from HUBS, so moving, renaming or
 * dropping a tab in the table moves every view together, and a view that grew its own list would fail here.
 * AN3.2 extends this to Needs you.
 */

const owner: Viewer = { canSection: () => true, isFullAdmin: true, hasPortalAccount: true };
const holding = (...s: string[]): Viewer => ({ canSection: (x) => s.includes(x), isFullAdmin: false, hasPortalAccount: false });

it('the sidebar lists the hubs of the table, in table order', () => {
  expect(visibleHubs(owner).map((h) => h.key)).toEqual(HUBS.map((h) => h.key));
});

it('each hub\'s tab bar is that hub\'s row of the table', () => {
  for (const h of HUBS) expect(hubTabBar(h.key, owner).map((t) => t.key)).toEqual(h.tabs.map((t) => t.key));
});

it('Jump to has one entry per tab with a destination, named after the hub and tab, matching the old name', () => {
  const expected = HUBS.flatMap((h) => h.tabs.filter((t) => t.path).map((t) => `${h.key}/${t.key}`));
  const idx = jumpIndex(owner);
  expect(idx.map((e) => `${e.hubKey}/${e.tabKey}`)).toEqual(expected);
  for (const e of idx) {
    const h = HUBS.find((x) => x.key === e.hubKey)!;
    const t = h.tabs.find((x) => x.key === e.tabKey)!;
    expect(e.label).toBe(`${h.label} > ${t.label}`);
    expect(e.words).toContain(t.old.label.toLowerCase());
    expect(e.href).toBe(t.path);
  }
});

it('hubForPath sends every tab path back to that tab', () => {
  for (const h of HUBS) for (const t of h.tabs) {
    if (!t.path || !t.path.startsWith('/admin')) continue;
    const r = hubForPath(t.path);
    expect(r && `${r.hub.key}/${r.tab.key}`).toBe(`${h.key}/${t.key}`);
  }
});

it('oldLinkHome finds both old "Agents" links and the renamed ones', () => {
  expect(oldLinkHome('Agents').map((r) => `${r.hub.key}/${r.tab.key}`)).toEqual(['ai-workforce/agents', 'ai-workforce/agent-dashboard']);
  expect(oldLinkHome('Inbox COS').map((r) => r.tab.label)).toEqual(['Inbox']);
  expect(oldLinkHome('No such link')).toEqual([]);
});

describe('a scoped viewer gets the same four views, filtered the same way', () => {
  const mentor = holding('dashboard', 'career_review');

  it('hubs and tab bars show only the tabs the viewer holds', () => {
    expect(visibleHubs(mentor).map((h) => `${h.key}:${h.tabs.map((t) => t.key).join(',')}`))
      .toEqual(['home:dashboard', 'students:portfolio', 'ai-workforce:agent-dashboard']);
    expect(hubTabBar('marketing', mentor)).toEqual([]);
  });

  it('Jump to holds the same tabs and nothing else', () => {
    expect(jumpIndex(mentor).map((e) => e.tabKey)).toEqual(['dashboard', 'portfolio', 'agent-dashboard']);
  });

  it('a hub opens on its first visible in-app tab; a fallback swaps the destination', () => {
    expect(visibleHubs(holding('lead_queue'))[0]).toMatchObject({ key: 'revenue', href: '/admin/lead-queue' });
    expect(visibleHubs(holding('students')).find((h) => h.key === 'students')?.href).toBe('/admin/students');
    expect(visibleHubs(holding('gov_contracts')).find((h) => h.key === 'gov')?.tabs.map((t) => t.key)).toEqual(['waiting', 'contracts']);
  });

  it('AI Training needs a linked portal account', () => {
    const tabs = (who: Viewer) => hubTabBar('students', who).map((t) => t.key);
    expect(tabs(holding('students'))).toEqual(['story', 'my-day']);
    expect(tabs({ ...holding('students'), hasPortalAccount: true })).toEqual(['story', 'my-day', 'ai-training']);
  });

  it('a viewer with no sections sees nothing', () => {
    expect(visibleHubs(holding())).toEqual([]);
    expect(jumpIndex(holding())).toEqual([]);
  });
});

// AN3.2: Needs you is a fifth view of the same table. Its rows, their links and the badge positions (hub entry, tab,
// group) all come from a tab's `needsYou`, so each row's link must open inside the very hub and tab that carries it.
it('Needs you rows come from the table, one per declared queue, each linking inside its own hub and tab', () => {
  const declared = HUBS.flatMap((h) => h.tabs.filter((t) => t.needsYou).map((t) => `${h.key}/${t.key}`));
  const links = needsYouLinks(owner);
  expect(links.map((l) => `${l.hubKey}/${l.tabKey}`)).toEqual(declared);
  expect(new Set(links.map((l) => l.key)).size).toBe(links.length);
  for (const l of links) {
    const r = hubForPath(l.href);
    expect(r && `${r.hub.key}/${r.tab.key}`).toBe(`${l.hubKey}/${l.tabKey}`);
    expect(HUBS.find((h) => h.key === l.hubKey)!.group).toBe(l.group);
  }
});
