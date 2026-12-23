import { HUBS, type Hub } from '../../../adminOs/hubs';
import identitiesFile from '../../../adminOs/__fixtures__/accessIdentities.json';
import snapshot from '../../../adminOs/__fixtures__/accessSnapshot.json';
import { viewAsAccess, viewAsSummary } from '../viewAsAccess';

/**
 * AF12.18, rewritten for AN1.4: View as describes the HUB sidebar. The load-bearing test is the LAST one: for every
 * identity in the frozen access snapshot (taken from the old sidebar at the base commit), what this panel says is
 * open equals exactly what that identity could reach before. Everything above it runs against a FIXTURE registry, so
 * the exact labels asserted cannot be broken by an unrelated nav edit. The fixture has a hub opened through a tab's
 * own section, a hub reachable only through a live list, a full-admin tab, and a tab that needs a portal account.
 */

const tab = (key: string, label: string, section: string | undefined, extra: Partial<Hub['tabs'][number]> = {}) =>
  ({ key, label, path: `/admin/${key}`, ...(section ? { section } : {}), old: { label, from: `/admin/${key}` }, ...extra });
const FIXTURE: Hub[] = [
  { key: 'marketing', label: 'Marketing', icon: 'm', group: 'grow', tabs: [
    tab('campaigns', 'Campaigns', 'campaigns'), tab('brands', 'Brands', 'brands'), tab('spend', 'Spend', 'revenue')] },
  { key: 'workforce', label: 'AI Workforce', icon: 'w', group: 'team', tabs: [
    { key: 'agents', label: 'Agents', section: 'agents', live: 'agents', old: { label: 'Agents', from: 'live:agents' } },
    tab('org', 'Organization', 'program')] },
  { key: 'comms', label: 'Communications', icon: 'c', group: 'grow', tabs: [tab('voice', 'Voice Studio', undefined, { fullAdmin: true })] },
  { key: 'students', label: 'Students', icon: 's', group: 'students', tabs: [
    tab('story', 'Student Story', 'students'), tab('training', 'AI Training', 'students', { requiresMgmtBridge: true, newTab: true })] },
];
const BUILDER = ['dashboard', 'campaigns', 'brands', 'agents'];
const area = (a: ReturnType<typeof viewAsAccess>, key: string) => a.areas.find((x) => x.key === key)!;

describe('viewAsAccess, against a fixture registry', () => {
  it('opens a hub on the tabs whose own sections the badge holds, and names the rest', () => {
    const m = area(viewAsAccess(BUILDER, {}, FIXTURE), 'marketing');
    expect(m).toMatchObject({ reach: 'open', pages: ['Campaigns', 'Brands'], withheldPages: ['Spend'] });
  });

  it('reports a hub reachable ONLY through a live list as via_list', () => {
    const w = area(viewAsAccess(BUILDER, {}, FIXTURE), 'workforce');
    expect(w).toMatchObject({ reach: 'via_list', pages: [], withheldPages: ['Organization'], lists: ['Agents'] });
  });

  it('withholds a hub with nothing held, and says which sections would open it', () => {
    const c = area(viewAsAccess(BUILDER, {}, FIXTURE), 'comms');
    expect(c).toMatchObject({ reach: 'withheld', sections: ['full admin'] });
    expect(area(viewAsAccess(BUILDER, {}, FIXTURE), 'marketing').sections).toEqual(['campaigns', 'brands', 'revenue']);
  });

  it('opens a full-admin tab only for a full admin', () => {
    expect(area(viewAsAccess(BUILDER, { isFullAdmin: true }, FIXTURE), 'comms').pages).toEqual(['Voice Studio']);
  });

  it('flags a tab that also needs a portal account when that is unknown, and decides it when known', () => {
    expect(area(viewAsAccess(['students'], {}, FIXTURE), 'students')).toMatchObject({ pages: ['Student Story', 'AI Training'], conditionalPages: ['AI Training'] });
    expect(area(viewAsAccess(['students'], { hasPortalAccount: false }, FIXTURE), 'students')).toMatchObject({ pages: ['Student Story'], conditionalPages: [] });
    expect(area(viewAsAccess(['students'], { hasPortalAccount: true }, FIXTURE), 'students').conditionalPages).toEqual([]);
  });

  it('counts the three reaches, and they account for every hub', () => {
    const a = viewAsAccess(BUILDER, {}, FIXTURE);
    expect([a.openCount, a.viaListCount, a.withheldCount]).toEqual([1, 1, 2]);
  });

  it('gives an empty section list nothing, and summarises it', () => {
    const a = viewAsAccess([], {}, FIXTURE);
    expect(a.openCount + a.viaListCount).toBe(0);
    expect(viewAsSummary(a)).toBe('No admin areas. All 4 are withheld.');
  });

  it('ignores a section the sidebar has no home for, and is pure', () => {
    expect(viewAsAccess([...BUILDER, 'not_a_section'], {}, FIXTURE)).toEqual(viewAsAccess(BUILDER, {}, FIXTURE));
    const before = JSON.stringify(FIXTURE);
    viewAsAccess(BUILDER, {}, FIXTURE);
    expect(JSON.stringify(FIXTURE)).toBe(before);
  });

  it('summarises what the badge opens, and says when a reach depends on a list', () => {
    expect(viewAsSummary(viewAsAccess(BUILDER, {}, FIXTURE))).toBe('2 of 4 admin areas, 1 of them only through a list.');
    expect(viewAsSummary(viewAsAccess(['campaigns'], {}, FIXTURE))).toBe('1 of 4 admin areas.');
  });
});

interface Identity { id: string; hasPortalAccount: boolean; sections: string[]; isFullAdmin: boolean }
const identities = (identitiesFile as { identities: Identity[] }).identities;
const frozen = snapshot as unknown as { identities: Record<string, { visible: Array<{ from: string }> }> };

describe('viewAsAccess, against the live registry and the frozen access snapshot', () => {
  it('defaults to the live registry: one area per hub', () => {
    expect(viewAsAccess(BUILDER).areas.map((a) => a.key)).toEqual(HUBS.map((h) => h.key));
  });

  /**
   * THE AGREEMENT TEST. For every identity, the pages and lists the panel calls open are exactly the sidebar entries
   * that identity reached at the base commit, no more and no fewer.
   */
  it.each(identities.map((i) => [i.id, i] as const))('%s: the panel describes exactly the snapshot\'s entries', (id, who) => {
    const a = viewAsAccess(who.sections, { isFullAdmin: who.isFullAdmin, hasPortalAccount: who.hasPortalAccount });
    const fromOf = (hubKey: string, label: string) =>
      HUBS.find((h) => h.key === hubKey)!.tabs.find((t) => t.label === label)!.old.from;
    const said = a.areas.flatMap((x) => [...x.pages, ...x.lists].map((l) => fromOf(x.key, l))).sort();
    expect(said).toEqual(frozen.identities[id].visible.map((v) => v.from).sort());
  });
});
