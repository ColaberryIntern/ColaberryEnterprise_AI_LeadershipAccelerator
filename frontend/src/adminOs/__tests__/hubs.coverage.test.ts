import { ALL_LINKS, NAV_GROUPS } from '../../components/Layout/adminNav';
import { FULL_ADMIN_LINKS } from '../../components/Layout/fullAdminNav';
import { HUBS, HUB_GROUPS, type HubTab } from '../hubs';

/**
 * AN1.2 coverage: every link the LIVE legacy sidebar has (adminNav.ts ALL_LINKS, FULL_ADMIN_LINKS and the live
 * sub-lists) has exactly one home in the hub registry, carrying the same section and the same display rules. It
 * walks the live lists rather than a fixed count, so a link another session adds to adminNav.ts fails here until
 * it is given a hub tab.
 */

const allTabs: Array<{ hub: string; tab: HubTab }> = HUBS.flatMap((h) => h.tabs.map((tab) => ({ hub: h.key, tab })));
const subLists = NAV_GROUPS.flatMap((g) => g.subLists ?? []);
const homesOf = (from: string) => allTabs.filter((t) => t.tab.old.from === from);

describe('every old sidebar link has exactly one hub tab', () => {
  it.each(ALL_LINKS.map((l) => [l.path, l] as const))('%s', (from, link) => {
    const homes = homesOf(from);
    expect(homes).toHaveLength(1);
    const { tab } = homes[0];
    expect(tab.path).toBe(link.path);
    expect(tab.section).toBe(link.section);
    expect(!!tab.newTab).toBe(!!link.newTab);
    expect(!!tab.requiresMgmtBridge).toBe(!!link.requiresMgmtBridge);
    expect(tab.fallbacks ?? []).toEqual(link.fallbacks ?? []);
    expect(tab.old.label).toBe(link.label);
    expect(tab.fullAdmin).toBeUndefined();
  });

  it.each(FULL_ADMIN_LINKS.map((l) => [l.path, l] as const))('full admin: %s', (from, link) => {
    const homes = homesOf(from);
    expect(homes).toHaveLength(1);
    expect(homes[0].tab).toMatchObject({ path: link.path, fullAdmin: true, old: { label: link.label } });
    expect(homes[0].tab.section).toBeUndefined();
  });

  it.each(subLists.map((sl) => [sl.source, sl] as const))('live list: %s', (source, sl) => {
    const homes = homesOf(`live:${source}`);
    expect(homes).toHaveLength(1);
    const { tab } = homes[0];
    expect(tab).toMatchObject({ live: source, section: sl.section, old: { label: sl.label } });
    expect((tab.livePaths ?? []).map(String)).toEqual(sl.paths.map(String));
  });

  it('has no tab without an old link, and counts 56 today', () => {
    const known = new Set([...ALL_LINKS.map((l) => l.path), ...FULL_ADMIN_LINKS.map((l) => l.path), ...subLists.map((s) => `live:${s.source}`)]);
    for (const { tab } of allTabs) expect(known.has(tab.old.from)).toBe(true);
    expect(allTabs).toHaveLength(known.size);
    expect(known.size).toBe(56);
  });

  it('moved the live agent list to AI Workforce (owner decision, 2026-12-22)', () => {
    expect(homesOf('live:agents')[0].hub).toBe('ai-workforce');
  });
});

describe('the registry matches the spec table', () => {
  it('lists Home and 12 hubs, in order, in their groups', () => {
    expect(HUBS.map((h) => `${h.group}:${h.label}`)).toEqual([
      'home:Home', 'grow:Revenue', 'grow:Marketing', 'grow:Communications', 'grow:Gov Contracts',
      'students:Admissions & Ops', 'students:Students', 'students:Placement', 'students:Program',
      'team:Interns', 'team:AI Workforce', 'team:Intelligence', 'settings:System',
    ]);
    expect(HUB_GROUPS.map((g) => g.label)).toEqual([null, 'Grow', 'Students', 'Team & AI', 'Settings']);
    expect(HUB_GROUPS.filter((g) => g.collapsedByDefault).map((g) => g.key)).toEqual(['settings']);
  });

  it('gives each hub the tabs the spec names', () => {
    const tabs = Object.fromEntries(HUBS.map((h) => [h.key, h.tabs.map((t) => t.label)]));
    expect(tabs).toEqual({
      home: ['Dashboard', 'War Room', 'CEO view', 'Trust Center'],
      revenue: ['Revenue'],
      marketing: ['Overview', 'Campaigns', 'Growth Journey', 'Visitors', 'Card performance', 'Flyer jobs', 'Brands', 'Lead sources', 'Ingest logs', 'Routing rules', 'Autonomous'],
      communications: ['Calendar', 'Messages', 'Outbound approvals', 'Content queue', 'Inbox', 'Missed opportunities', 'Voice Studio'],
      gov: ['Opportunities', 'Waiting on me', 'Contracts'],
      'admissions-ops': ['Admissions & Ops'],
      students: ['Student Story', 'Portfolio Review', 'My Day', 'AI Training'],
      placement: ['Student prep', 'Review queue', 'Inbox health', 'Bookings', 'Placements and fees'],
      program: ['Accelerator', 'Curriculum', 'Live Studio setup'],
      interns: ['Applications'],
      'ai-workforce': ['Agents', 'Organization', 'Agent dashboard', 'Tools', 'Project Factory', 'CB System'],
      intelligence: ['Intelligence OS', 'Enterprise Intelligence', 'Insights'],
      system: ['Platform Operations', 'Orchestration Health', 'Tickets', 'Automated Reports', 'Governance', 'Governance Policies', 'Settings'],
    });
  });

  it('marks Revenue and Admissions & Ops as references to their own registries', () => {
    expect(HUBS.filter((h) => h.registry).map((h) => [h.key, h.registry])).toEqual([['revenue', 'revenue'], ['admissions-ops', 'admissions_ops']]);
  });

  it('keeps tab keys unique within each hub and hub keys unique', () => {
    expect(new Set(HUBS.map((h) => h.key)).size).toBe(HUBS.length);
    for (const h of HUBS) expect(new Set(h.tabs.map((t) => t.key)).size).toBe(h.tabs.length);
  });
});
