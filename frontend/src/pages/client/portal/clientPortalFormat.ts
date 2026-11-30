/**
 * Client portal formatting (EP1.2). Instants are shown in the VIEWER's time zone with its abbreviation;
 * calendar dates (due dates, stored as DATE) are shown as the same calendar day everywhere, never
 * shifted by a time zone.
 */

/** An instant (ISO with offset) in the viewer's zone, e.g. "Thu, Dec 3, 4:00 PM EST". */
export function fmtInstant(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/** A calendar date "YYYY-MM-DD" as "Fri, Dec 4", the same day in every zone. */
export function fmtDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
}

/** Short relative day for activity: "Today", "Yesterday", else "Dec 1". */
export function fmtAgo(iso: string, now = new Date(), timeZone?: string): string {
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone });
  if (day(new Date(iso)) === day(now)) return 'Today';
  if (day(new Date(iso)) === day(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric' });
}

export const TEAM_ROLE_LABEL: Record<string, string> = { account_lead: 'Account lead', delivery_lead: 'Delivery lead', sponsor: 'Executive sponsor' };

/** A clock time in the viewer's zone, e.g. "10:00 AM CST" (EP1.6 slot buttons). */
export function fmtTime(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/** EP3.2: every colleague takes a training seat; past the seat count the invite waits for Colaberry. */
export function inviteNote(email: string, r: { status: 'sent' | 'pending'; reason?: string }): string {
  if (r.status === 'sent') return `Invite sent to ${email}.`;
  if (r.reason === 'send_failed') return `We could not send the invite to ${email} just now. Colaberry will send it.`;
  return `All seats are in use, so ${email} is waiting for Colaberry to approve a seat.`;
}
