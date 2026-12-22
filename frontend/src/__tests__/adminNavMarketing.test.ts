import {
  sectionForPath,
  ALL_LINKS,
  NAV_GROUPS,
  UNLISTED_PATH_SECTIONS,
} from '../components/Layout/adminNav';
import { MARKETING_DESTINATIONS } from '../pages/admin/marketing/MarketingHub';

/**
 * Marketing Operations navigation — every route resolves, and no dead links are advertised.
 *
 * TWO SEPARATE OBLIGATIONS, deliberately not conflated:
 *
 *  1. Every marketing route must RESOLVE to a section. `ProtectedRoute` computes
 *     `allowed = section ? canSection(section) : !isScopedRep`, and the backend
 *     `mgmtSectionGate` is deny-by-default for a scoped role. A path that resolves to null
 *     therefore bounces scoped identities off a page the API would happily have served — or
 *     403s them with an error nothing in the code explains. Classification is free; an
 *     unmapped path is a latent bug that surfaces on the day someone's role changes.
 *
 *  2. Only routes that EXIST may appear in the sidebar. The build spec lists fifteen marketing
 *     destinations as the target information architecture; this phase delivers a handful of
 *     them. Registering all fifteen as sidebar links would advertise roughly nine dead ends,
 *     which is worse than an incomplete menu: a link that goes nowhere reads as a broken
 *     product, while an absent one reads as work in progress.
 *
 * These pull in opposite directions and the resolution is the point of this suite: classify
 * everything, link only what is built.
 */

/** Every marketing destination named in build spec section 4. */
const SPEC_ROUTES = [
  '/admin/marketing',
  '/admin/marketing/campaigns',
  '/admin/marketing/campaigns/abc-123',
  '/admin/marketing/calendar',
  '/admin/marketing/compose',
  '/admin/marketing/content',
  '/admin/marketing/publishing',
  '/admin/marketing/ads',
  '/admin/marketing/audiences',
  '/admin/marketing/assets',
  '/admin/marketing/inbox',
  '/admin/marketing/experiments',
  '/admin/marketing/attribution',
  '/admin/marketing/connectors',
  '/admin/marketing/settings',
  '/admin/marketing/brands',
  '/admin/marketing/performance',
];

describe('every marketing route resolves to a section', () => {
  it.each(SPEC_ROUTES)('%s is not null', (path) => {
    expect(sectionForPath(path)).not.toBeNull();
  });

  /**
   * Brands left this section on 2026-10-16. It is a child path of `/admin/marketing` and is
   * deliberately NOT 'campaigns' any more, so it is excluded here and asserted on its own below.
   * Listing it as an exception rather than deleting it keeps the fact visible: the one route in
   * this spec that does not follow the prefix rule, and why.
   */
  const BRANDS_ROUTE = '/admin/marketing/brands';
  const CAMPAIGN_ROUTES = SPEC_ROUTES.filter((p) => p !== BRANDS_ROUTE);

  it('resolves them all to campaigns, by longest-prefix inheritance', () => {
    // The mechanism worth pinning: `sectionForPath` matches on longest prefix, so the single
    // `/admin/marketing` entry already covers every child. That is why this suite adds no
    // per-route registrations - they would be redundant, and redundancy here is what drifts.
    for (const path of CAMPAIGN_ROUTES) {
      expect(sectionForPath(path)).toBe('campaigns');
    }
  });

  it('resolves BRANDS to its own section, overriding the prefix', () => {
    // A longer, more specific entry beats the group's. If this ever falls back to 'campaigns',
    // the product-experience role is 403d against the only page it was granted.
    expect(sectionForPath(BRANDS_ROUTE)).toBe('brands');
    expect(sectionForPath('/admin/brands')).toBe('brands');
  });

  it('agrees with the backend section for the same surface', () => {
    // The frontend gate and `mgmtSectionGate` must classify a path identically. When they
    // disagree, ProtectedRoute admits an identity the API then refuses, and the user gets a
    // shell whose every call fails with nothing explaining why.
    //
    // Asserted against the BACKEND's values rather than against each other: the old form here
    // compared brands to marketing, which passed for the wrong reason the moment both changed
    // together and would have passed even if both had become 'nonsense'.
    expect(sectionForPath('/admin/marketing')).toBe('campaigns'); // mgmtSectionGate: campaigns
    expect(sectionForPath('/admin/brands')).toBe('brands'); //        mgmtSectionGate: brands
    expect(sectionForPath('/admin/brands')).not.toBe(sectionForPath('/admin/marketing'));
  });

  it('a deeply nested future route still resolves', () => {
    // Detail, tab and action routes added later must not fall off the map.
    expect(sectionForPath('/admin/marketing/campaigns/abc/attribution/model/last-touch')).toBe(
      'campaigns',
    );
  });

  it('does not swallow a non-marketing path that merely starts similarly', () => {
    // Guards against a prefix rule that is too greedy. `/admin/marketing-ops` is not a child of
    // `/admin/marketing` and must not inherit by string accident.
    //
    // NOTE: `sectionForPath` requires an exact match or a `/`-delimited prefix, which is what
    // makes this hold. A naive `startsWith(link.path)` would return 'campaigns' here.
    expect(sectionForPath('/admin/marketing-ops-does-not-exist')).toBeNull();
  });
});

describe('the sidebar advertises only what exists', () => {
  // Scoped to the Marketing GROUP rather than to every path starting '/admin/marketing'.
  //
  // The path filter was right while Marketing owned every one of those routes. On 2026-10-16
  // brand admin became its own section with its own owner, and its rail entry points at
  // /admin/marketing/brands — so a path filter counts it as a second Marketing button and fails
  // an instruction it does not actually break. Ali's rule ("just have one button for Marketing",
  // 8 Oct) collapsed eight rows belonging to ONE section; the Brands row belongs to another.
  //
  // Asserted by group, so the rule it enforces is the rule that was given.
  const marketingGroup = NAV_GROUPS.find((g) => g.label === 'Marketing');
  const marketingLinks = marketingGroup ? marketingGroup.links : [];

  it('links no marketing route that this phase has not built', () => {
    // The destinations below are in the spec's target IA and are NOT delivered yet. If a
    // future change adds a sidebar entry for one, it must add the page in the same diff - this
    // assertion is what forces those two to travel together.
    //
    // It is also what kept every DELIVERED page out of the sidebar until 2026-09-17. Content
    // and Publishing shipped, were routed, and stayed on this list; the suite stayed green
    // while the pages were reachable only by typing a URL. A list of what is forbidden has to
    // be pruned as things are built, or it silently becomes a list of what is hidden.
    const notBuiltYet = [
      '/admin/marketing/ads', '/admin/marketing/audiences', '/admin/marketing/assets',
      '/admin/marketing/inbox', '/admin/marketing/experiments', '/admin/marketing/attribution',
      '/admin/marketing/connectors',
    ];
    const advertised = marketingLinks.map((l) => l.path);
    expect(advertised.filter((p) => notBuiltYet.includes(p))).toEqual([]);
  });

  it('still exposes the marketing command center itself', () => {
    // The inverse failure: pruning so enthusiastically that the built page becomes unreachable.
    expect(marketingLinks.map((l) => l.path)).toContain('/admin/marketing');
  });

  it('lists every marketing page that has actually been built', () => {
    // The obligation this suite was written for: a page that EXISTS must be findable. Each of
    // these was routed and orphaned until the Marketing nav group landed.
    //
    // THE OBLIGATION MOVED, IT DID NOT GO AWAY. On 2026-10-08 the rail collapsed to one button
    // at Ali's request - "Delete the link on the left side navigation so we can just have one
    // button for Marketing" - so the doors now live on the Overview. Asserting against the
    // sidebar here would have failed; DELETING the assertion would have re-opened exactly the
    // orphaned-page hole this test exists to close. So it asserts the hub instead.
    const built = [
      '/admin/marketing/composer',
      '/admin/marketing/content',
      '/admin/marketing/calendar',
      '/admin/marketing/landing-pages',
      '/admin/marketing/publishing',
      '/admin/marketing/brands',
      '/admin/marketing/performance',
      '/admin/marketing/ad-spend',
      '/admin/marketing/open-house-attendees',
    ];
    const reachable = MARKETING_DESTINATIONS.map((d) => d.to);
    built.forEach((p) => expect(reachable).toContain(p));
  });

  it('keeps the sidebar down to the one Marketing button', () => {
    // The change itself. More than one link here means the rail is creeping back.
    expect(marketingLinks.map((l) => l.path)).toEqual(['/admin/marketing']);
  });

  it('names each door for what the operator is doing, not for the component behind it', () => {
    // From Ali's prototype, 2026-10-07. "Composer" and "Content" were the system's words for
    // itself; somebody arriving to write a post looks for "New post". Pinned because a label is
    // exactly the kind of thing a later edit reverts to the internal name without noticing.
    //
    // Asserted on the HUB since 2026-10-08: the rail carries one button now, so these labels
    // live on the Overview. The guarantee is unchanged - only where it is kept.
    const byPath = Object.fromEntries(MARKETING_DESTINATIONS.map((d) => [d.to, d.label]));
    expect(byPath['/admin/marketing/composer']).toBe('New post');
    expect(byPath['/admin/marketing/content']).toBe('All posts');
    expect(byPath['/admin/marketing/publishing']).toBe('Publishing queue');
    expect(byPath['/admin/marketing/brands']).toBe('Brands & channels');
    expect(byPath['/admin/marketing/library']).toBe('Library');
    // The internal names must not come back as labels.
    const labels = MARKETING_DESTINATIONS.map((d) => d.label);
    expect(labels).not.toContain('Composer');
    expect(labels).not.toContain('Content');
  });

  it('orders the doors the way the work happens', () => {
    // Write it, see them all, see when, build where it points, watch it go out, read the
    // result, set it up. Landing pages sits before the queue because you choose a destination
    // before anything is sent. Moved from the rail to the hub with the rest of the navigation.
    expect(MARKETING_DESTINATIONS.map((d) => d.label)).toEqual([
      'New post', 'All posts', 'Calendar', 'Landing pages',
      // Ad spend sits after Performance: record what the ads cost, next to where the return is read.
      // Open House signups follows it: the ads buy registrations, and this is where you read who
      // actually registered - across BOTH rosters, which is the whole reason the page exists.
      'Publishing queue', 'Performance', 'Ad spend', 'Open House signups', 'Brands & channels',
      // Library is LAST, under the same Set up heading and after Brands & channels, because the
      // order of that pair is the order of the work: first say who a brand posts as, then stock
      // what it has to post. A library with no connected channel is a cupboard with no door.
      'Library',
    ]);
  });

  it('groups those links under a Marketing heading, not inside Campaigns', () => {
    const marketing = NAV_GROUPS.find((g) => g.label === 'Marketing');
    expect(marketing).toBeDefined();
    // Section stays `campaigns`: it is what mgmtSectionGate maps these APIs to, and a link
    // whose section the API does not recognise renders for someone the API will then 403.
    expect(marketing!.section).toBe('campaigns');
    expect(marketing!.links[0].path).toBe('/admin/marketing');
    const campaigns = NAV_GROUPS.find((g) => g.label === 'Campaigns');
    expect(campaigns!.links.map((l) => l.path)).not.toContain('/admin/marketing');
  });
});

describe('icon convention', () => {
  it('no nav icon carries the ri- prefix', () => {
    // The prefix is added by the rendering component. An icon stored as `ri-broadcast-line`
    // renders as `ri-ri-broadcast-line` and silently shows nothing - a blank square rather
    // than an error, which is why this is worth a test rather than a code review.
    const offenders = ALL_LINKS.filter((l) => l.icon && l.icon.startsWith('ri-'));
    expect(offenders.map((l) => `${l.path}: ${l.icon}`)).toEqual([]);
  });

  it('every unlisted path section names a section that some link also uses', () => {
    // UNLISTED_PATH_SECTIONS is the contract for routes with no sidebar entry. A section key
    // invented here and used nowhere else is a typo that resolves to a permission nobody holds.
    // RV1.4: a link's fallback sections count (leads and lead_queue reach the sidebar through the Revenue entry).
    const known = new Set(ALL_LINKS.flatMap((l) => [l.section, ...(l.fallbacks ?? []).map((f) => f.section)]).filter(Boolean));
    for (const [, section] of UNLISTED_PATH_SECTIONS) {
      expect(known.has(section)).toBe(true);
    }
  });
});
