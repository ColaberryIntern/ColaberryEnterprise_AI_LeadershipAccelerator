/**
 * classroomWeekCards — PURE: which cards belong in the Classroom's week-N view.
 *
 * WHY THIS IS ITS OWN MODULE (RI-2, reach, 2026-12-05)
 * This was one inline `.filter((c) => c.week === week)` inside a `useMemo`, which made the rule
 * that decides a notice's reach impossible to test without mounting the whole page. It is pulled
 * out so the rule can be asserted directly and so a future edit to it fails a test rather than
 * quietly changing what every student sees.
 *
 * THE RULE, and the reason for it
 * The platform already expresses "this is not tied to a week" as `week: null` — `isWeekGated` in
 * `todayFeedPlan` treats a null week as exempt from every week gate, the intel pipeline has
 * shipped cards that way for months, and the admin timeline editor offers an "Unscheduled" week
 * tab for exactly this. The Today feed honored it. The Classroom did not: `null === 7` is false
 * for every week tab, so a null-week card was fetched, shipped to the browser, and rendered
 * nowhere. Invisible rather than broken, which is why it went unnoticed — the admin UI gives no
 * hint that half the student surface ignores what you put in that tab.
 *
 * NARROWED TO THE ANNOUNCEMENT BAND ON PURPOSE. Admitting every null-week card would also pour
 * Today's rotating intel cards (ai_news_flash, ai_tool_of_the_day, market_intelligence, ...) into
 * all twelve week tabs; those are Today's content and belong there. The predicate is keyed on
 * `render_band` rather than `type` because the band is what the type registry defines as the
 * broadcast lane, so a future notice type lands in it without another edit here.
 *
 * ONE CARD, NOT TWELVE. The alternative — a copy of the notice on each of weeks 1-12 — does not
 * survive the platform: `setupAnnouncementCards.refreshWeek` keeps the lowest-order published
 * announcement per (program, week) and archives the rest, so eleven of twelve would be silently
 * archived the next time anyone ran that script.
 */

/** The only two fields this decision reads. Structural, so it needs no feed type import. */
export interface WeekScopedCard {
  week?: number | null;
  render_band?: string | null;
}

/**
 * PURE — is this card an evergreen notice: a broadcast with no week of its own?
 *
 * Both halves are required. A week-1 announcement is a weekly kickoff, not a notice, and must
 * stay in week 1; a null-week lesson is an authoring mistake and must not be shown everywhere.
 */
export function isEvergreenNotice(card: WeekScopedCard | null | undefined): boolean {
  if (!card || typeof card !== 'object') return false;
  return (card.week === null || card.week === undefined) && card.render_band === 'announcement';
}

/**
 * PURE — the cards the week-N view shows: that week's own cards, plus every evergreen notice.
 *
 * Order is preserved from the input so the caller's own sort still decides layout.
 *
 * `week` is `number | null` because the Classroom's own week state starts null and is filled by
 * an effect, so there is one render before a week is chosen. A null week is passed STRAIGHT
 * THROUGH to the equality rather than special-cased, which keeps that first render byte-identical
 * to the behavior before this module existed (`c.week === week`, which with a null week matched
 * the null-week cards). Returning `[]` there would have been defensible and would also have been
 * a silent change to a frame nobody asked about.
 */
export function weekCardsFor<T extends WeekScopedCard>(
  cards: T[] | null | undefined,
  week: number | null,
): T[] {
  if (!Array.isArray(cards)) return [];
  return cards.filter((c) => (!!c && c.week === week) || isEvergreenNotice(c));
}
