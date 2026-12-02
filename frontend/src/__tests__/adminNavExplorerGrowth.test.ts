import { ALL_LINKS, NAV_GROUPS, UNLISTED_PATH_SECTIONS, sectionForPath } from '../components/Layout/adminNav';

/**
 * Explorer Growth is OFF THE MENU but STILL REACHABLE, asserted together.
 *
 * ── WHY THE ENTRY WENT ──────────────────────────────────────────────────────
 *
 * Ali, 2026-12-01: "Explorer growth and growth journey should be 1 and broken
 * down by brand." They were already one page - `/admin/explorer-growth` renders
 * `ExplorerGrowthRedirect`, which forwards to `/admin/growth-journey` whenever
 * the master flag is on - so the nav was showing two links onto the same
 * workspace. Only the link was removed.
 *
 * ── WHY THIS FILE DID NOT JUST GET DELETED WITH IT ──────────────────────────
 *
 * Deleting the link is the easy half. The half that breaks production is
 * silent: `sectionForPath` resolves against `ALL_LINKS`, so with the link gone
 * and no replacement the path returns `null`, and ProtectedRoute computes
 *
 *     allowed = section ? canSection(section) : !isScopedRep
 *
 * which BOUNCES every scoped identity following an old bookmark - off a path
 * the API would have served, and away from the flag-off fallback to Explorer's
 * own page. The `UNLISTED_PATH_SECTIONS` row is what prevents that, and a row
 * nothing asserts is a row a future tidy-up deletes.
 *
 * So this suite now pins BOTH halves. Re-adding the nav entry fails the first
 * describe; dropping the unlisted row fails the second. The original file's
 * lesson still applies: a criterion satisfied by the status quo is not a
 * criterion, so every assertion below fails on the change it guards.
 */

const PATH = '/admin/explorer-growth';

/** A canSection predicate for an identity holding exactly these sections. */
const holding =
  (...sections: string[]) =>
  (s: string) =>
    sections.includes(s);

/** Reproduces AdminLayout's filter, as the sibling suite does. */
const visibleLinks = (canSection: (s: string) => boolean) =>
  NAV_GROUPS.flatMap((g) => g.links.filter((l) => canSection(l.section ?? g.section)).map((l) => l.path));

/** Reproduces ProtectedRoute's rule verbatim, which is the thing that matters here. */
const protectedRouteAllows = (pathname: string, canSection: (s: string) => boolean, isScopedRep: boolean) => {
  const section = sectionForPath(pathname);
  return section ? canSection(section) : !isScopedRep;
};

describe('the Explorer Growth nav entry is gone', () => {
  it('is not in ALL_LINKS', () => {
    expect(ALL_LINKS.map((l) => l.path)).not.toContain(PATH);
  });

  it('is not visible to anyone, including a full admin', () => {
    // A full admin is the strongest case: if the link survived anywhere in
    // NAV_GROUPS, this is the assertion that finds it.
    expect(visibleLinks(() => true)).not.toContain(PATH);
  });

  it('leaves Growth Journey as the ONE entry for this workspace', () => {
    // Across the whole nav, not one group: more than one group carries
    // `section: 'campaigns'`, so finding "the campaigns group" picks the wrong
    // one. Asking the entire nav is both stronger and immune to that.
    const growthLinks = NAV_GROUPS.flatMap((g) => g.links)
      .map((l) => l.path)
      .filter((p) => /\/admin\/(explorer-)?growth/.test(p));
    expect(growthLinks).toEqual(['/admin/growth-journey']);
  });
});

describe('but the route is still classified, so a bookmark still works', () => {
  it('is listed in UNLISTED_PATH_SECTIONS as campaigns', () => {
    // Must match `mgmtSectionPaths.ts`'s PATH_SECTION row for
    // `/api/admin/explorer-growth`. If these two disagree, a bookmark lands on a
    // shell whose every call 403s.
    expect(UNLISTED_PATH_SECTIONS.find(([p]) => p === PATH)).toEqual([PATH, 'campaigns']);
  });

  it('still resolves to campaigns rather than null', () => {
    // The whole point. `null` here is the bounce bug.
    expect(sectionForPath(PATH)).toBe('campaigns');
  });

  it('admits an identity holding campaigns', () => {
    expect(protectedRouteAllows(PATH, holding('campaigns'), true)).toBe(true);
  });

  it.each([
    ['curriculum', ['dashboard', 'program']],
    ['revenue', ['dashboard', 'revenue', 'leads']],
    ['admissions', ['dashboard', 'lead_ingestion']],
    ['support', ['students']],
    ['mentor', ['dashboard', 'career_review']],
    ['community_organizer', ['dashboard']],
  ])('still refuses the scoped role %s', (_role, sections) => {
    // Copied from the backend's `mgmtRoles.ts`. None holds `campaigns`, so this
    // stays an owner/admin surface even though it no longer appears in the nav.
    // Without the unlisted row these would all flip to ADMITTED, which is the
    // exact disagreement UNLISTED_PATH_SECTIONS exists to close.
    expect(protectedRouteAllows(PATH, holding(...sections), true)).toBe(false);
  });

  it('does not let the prefix leak into a sibling route', () => {
    expect(sectionForPath('/admin/explorer-growth-legacy')).not.toBe('campaigns');
  });
});
