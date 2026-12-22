import { ALL_LINKS, NAV_GROUPS, PINNED_LINKS, firstAccessiblePath, sectionForPath, type NavLink } from '../adminNav';
import { linkActiveOn, linkMatchesQuery, linkPaths, resolveLink } from '../adminNavResolve';
import { mgmtNextAllowlist } from '../../../pages/portal/mgmtNext';

/**
 * RV1.4: the nine REVENUE sidebar links became one pinned "Revenue" entry (M0 Q1). The route gate must answer exactly
 * as before, everyone who could reach a Revenue page still finds the entry, and nobody else gains it.
 */
const holding = (...s: string[]) => (x: string) => s.includes(x);
const entry = PINNED_LINKS.find((l) => l.label === 'Revenue') as NavLink;

describe('sectionForPath is unchanged for the nine old Revenue paths (before/after table)', () => {
  // The sections each path had as a link in the REVENUE group at 438ee8233.
  const BEFORE: Array<[string, string]> = [
    ['/admin/revenue', 'revenue'], ['/admin/revenue-room', 'revenue'], ['/admin/refunds', 'revenue'],
    ['/admin/leads', 'leads'], ['/admin/pipeline', 'leads'], ['/admin/enterprise-clients', 'revenue'],
    ['/admin/opportunities', 'revenue'], ['/admin/funnel', 'revenue'], ['/admin/lead-queue', 'lead_queue'],
  ];
  it.each(BEFORE)('%s and its detail paths stay %s', (p, section) => {
    expect(sectionForPath(p)).toBe(section);
    expect(sectionForPath(`${p}/42`)).toBe(section);
    expect(sectionForPath(`${p}x`)).toBeNull(); // '/'-delimited: no neighbour claims the section
  });
  it('the workspace paths under /admin/revenue stay revenue', () => {
    for (const p of ['/admin/revenue/cash', '/admin/revenue/cash/payments', '/admin/revenue/agent']) expect(sectionForPath(p)).toBe('revenue');
  });
});

describe('one Revenue entry, for each kind of identity', () => {
  it.each([
    ['owner / admin (every section)', () => true, '/admin/revenue'],
    ['revenue role (dashboard, revenue, leads)', holding('dashboard', 'revenue', 'leads'), '/admin/revenue'],
    ['leads only (sales rep)', holding('leads'), '/admin/leads'],
    ['lead_queue only (reviewer)', holding('lead_queue'), '/admin/lead-queue'],
  ])('%s gets it, opening %s', (_n, can, path) => {
    const r = resolveLink(entry, can as (s: string) => boolean);
    expect(r?.label).toBe('Revenue');
    expect(r?.path).toBe(path);
    expect((can as (s: string) => boolean)(sectionForPath(r!.path)!)).toBe(true); // the gate admits where it points
  });
  it('an identity holding none of the three does not get it', () => {
    expect(resolveLink(entry, holding('dashboard', 'campaigns', 'students'))).toBeNull();
  });
  it('no NAV_GROUP links a Revenue page any more; the entry sits after Admissions & Ops', () => {
    const groupPaths = NAV_GROUPS.flatMap((g) => g.links.map((l) => l.path));
    for (const p of ['/admin/revenue', '/admin/leads', '/admin/pipeline', '/admin/lead-queue', '/admin/refunds']) expect(groupPaths).not.toContain(p);
    const labels = PINNED_LINKS.map((l) => l.label);
    expect(labels.indexOf('Revenue')).toBe(labels.indexOf('Admissions & Ops') + 1);
    expect(ALL_LINKS.filter((l) => l.label === 'Revenue')).toHaveLength(1);
  });
});

describe('the entry still behaves like the nine links it replaced', () => {
  it('is highlighted on every page its workspace wraps, and nowhere else', () => {
    for (const p of ['/admin/revenue', '/admin/revenue/cash', '/admin/leads/42', '/admin/lead-queue', '/admin/funnel', '/admin/revenue-room/x']) {
      expect(linkActiveOn(entry, p)).toBe(true);
    }
    for (const p of ['/admin/revenue-flowx', '/admin/leadsomething', '/admin/people']) expect(linkActiveOn(entry, p)).toBe(false);
  });
  it('the Jump-to search finds it by any old page name', () => {
    for (const q of ['leads', 'pipeline', 'refunds', 'funnel', 'opportunities', 'lead queue', 'revenue room', 'enterprise']) {
      expect(linkMatchesQuery(entry, q)).toBe(true);
    }
    expect(linkMatchesQuery(entry, 'brands')).toBe(false);
    expect(linkMatchesQuery({ path: '/x', label: 'X', icon: 'x' }, 'x')).toBe(true); // a plain link matches as before
  });
  it('the bridge allowlist keeps the fallback pages', () => {
    const list = mgmtNextAllowlist();
    for (const p of linkPaths(entry)) expect(list).toContain(p);
  });
  it('a Lead Queue reviewer still lands on the queue after sign-in', () => {
    expect(firstAccessiblePath(holding('lead_queue'))).toBe('/admin/lead-queue');
    expect(firstAccessiblePath(holding('leads'))).toBe('/admin/leads');
  });
});
