/**
 * Next event link (WL9.3): the Eventbrite link for the class after this one, stored at setup so the
 * recap email needs nothing extra after class. Pure helpers, so the rules are testable without a page.
 */

/** The Friday before an air date (YYYY-MM-DD): the most recent Friday strictly before it. Monday air -> 3 days earlier. */
export function fridayBefore(airDate: string): string {
  const d = new Date(`${airDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (((d.getUTCDay() - 5 + 7) % 7) || 7));
  return d.toISOString().slice(0, 10);
}

/** Missing, and it matters now: a Weekly Live class with no link, from the Friday before air through air day. */
export function linkMissingNow(row: { is_weekly_live?: boolean; has_next_event_link?: boolean; session_date: string | null }, today: string): boolean {
  if (!row.is_weekly_live || row.has_next_event_link || !row.session_date) return false;
  return today >= fridayBefore(row.session_date) && today <= row.session_date;
}

/** Same rule as the server, so a bad link is caught before the save: https on eventbrite.com or a subdomain. */
export function isEventbriteLink(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const h = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (h === 'eventbrite.com' || h.endsWith('.eventbrite.com'));
  } catch {
    return false;
  }
}
