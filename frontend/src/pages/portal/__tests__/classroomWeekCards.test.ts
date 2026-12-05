/**
 * RI-2 reach: the rule that decides whether one notice reaches all twelve weeks.
 *
 * The Skilljar/Claude Academy closure notice reached Week 1 only, and the ask was for it to reach
 * every week. The platform already had the mechanism — `week: null`, which the Today feed treats
 * as exempt from every week gate — and the Classroom was the half that ignored it, because
 * `null === 7` is false for every week tab.
 *
 * These tests pin both directions, and the second direction is the one that matters more: the
 * narrowing. Letting EVERY null-week card through would also pour Today's rotating intel cards
 * into all twelve week tabs, which is a much more visible regression than the bug being fixed.
 */
import { isEvergreenNotice, weekCardsFor, WeekScopedCard } from '../classroomWeekCards';

const c = (week: number | null | undefined, render_band: string): WeekScopedCard & { id: string } => ({
  id: `${render_band}-${String(week)}`, week, render_band,
});

describe('isEvergreenNotice', () => {
  it('is true for a null-week announcement -- the notice this ticket is about', () => {
    expect(isEvergreenNotice(c(null, 'announcement'))).toBe(true);
    expect(isEvergreenNotice(c(undefined, 'announcement'))).toBe(true);
  });

  it('is FALSE for a week-1 announcement -- that is the weekly kickoff, not a notice', () => {
    // The distinction the whole fix rests on. Every week has its own "This Week — <topic>"
    // announcement; treating those as notices would show all twelve of them in all twelve weeks.
    expect(isEvergreenNotice(c(1, 'announcement'))).toBe(false);
    expect(isEvergreenNotice(c(0, 'announcement'))).toBe(false);
    expect(isEvergreenNotice(c(12, 'announcement'))).toBe(false);
  });

  it("is FALSE for Today's null-week intel cards -- they belong to Today", () => {
    // These exist in production right now at week: null on the same program. Admitting them is
    // the regression a wider predicate would have shipped.
    for (const band of ['intel', 'overview', 'warmup', 'deepdive', 'peer_wins', 'quiz', 'survey']) {
      expect(isEvergreenNotice(c(null, band))).toBe(false);
    }
  });

  it('is false for junk input rather than throwing', () => {
    expect(isEvergreenNotice(null)).toBe(false);
    expect(isEvergreenNotice(undefined)).toBe(false);
    expect(isEvergreenNotice({} as WeekScopedCard)).toBe(false);
    expect(isEvergreenNotice('nope' as unknown as WeekScopedCard)).toBe(false);
    expect(isEvergreenNotice({ week: null, render_band: null })).toBe(false);
  });
});

describe('weekCardsFor', () => {
  const feed = [
    c(1, 'announcement'),      // week 1's own kickoff
    c(1, 'warmup'),
    c(7, 'announcement'),      // week 7's own kickoff
    c(7, 'deepdive'),
    c(null, 'announcement'),   // THE NOTICE
    c(null, 'intel'),          // Today's rotating content
  ];

  it('shows the notice in EVERY week -- the reach fix', () => {
    for (const week of [1, 7]) {
      const ids = weekCardsFor(feed, week).map((x) => x.id);
      expect(ids).toContain('announcement-null');
    }
  });

  it("keeps each week's OWN cards and excludes the other week's", () => {
    const ids = weekCardsFor(feed, 7).map((x) => x.id);
    expect(ids).toEqual(['announcement-7', 'deepdive-7', 'announcement-null']);
    expect(ids).not.toContain('warmup-1');
    expect(ids).not.toContain('announcement-1');
  });

  it("does NOT leak Today's null-week intel cards into a week view", () => {
    expect(weekCardsFor(feed, 1).map((x) => x.id)).not.toContain('intel-null');
  });

  it('preserves input order, so the caller\'s own sort still decides layout', () => {
    expect(weekCardsFor(feed, 1).map((x) => x.id))
      .toEqual(['announcement-1', 'warmup-1', 'announcement-null']);
  });

  it('shows the notice even in a week with no content of its own', () => {
    // A notice must not depend on the week being populated -- an empty week is exactly when a
    // student is most likely to be looking for one.
    expect(weekCardsFor(feed, 9).map((x) => x.id)).toEqual(['announcement-null']);
  });

  it('returns nothing for a missing or malformed feed rather than throwing', () => {
    expect(weekCardsFor(null, 1)).toEqual([]);
    expect(weekCardsFor(undefined, 1)).toEqual([]);
    expect(weekCardsFor([] as WeekScopedCard[], 1)).toEqual([]);
    expect(weekCardsFor([null as unknown as WeekScopedCard], 1)).toEqual([]);
  });

  it('is byte-identical to the OLD behavior on the first render, before a week is chosen', () => {
    // `week` state starts null and an effect fills it, so there is one render with week=null.
    // The old inline rule was `c.week === week`, which with a null week matched every null-week
    // card. Passing null straight through preserves that frame exactly, rather than quietly
    // changing it to "show nothing" while fixing something else.
    const ids = weekCardsFor(feed, null).map((x) => x.id);
    expect(ids).toEqual(['announcement-null', 'intel-null']);
  });

  it('is unchanged for a feed with no evergreen notice at all -- the common case today', () => {
    const plain = [c(1, 'announcement'), c(1, 'warmup'), c(2, 'warmup')];
    expect(weekCardsFor(plain, 1).map((x) => x.id)).toEqual(['announcement-1', 'warmup-1']);
  });
});
