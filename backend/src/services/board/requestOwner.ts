/**
 * Who does an approved change request, and by when (CC-20261212-knae). PURE, no I/O.
 *
 * Before this, approving a change request named nobody: the ticket stayed assigned to the intern and the approver, the
 * sync posted "Approved by Ali. Work it on this ticket.", and the Tab Board showed the request as "build" with no owner.
 * Victoria's request (c9d51dac, approved 2026-12-08) sat four days that way. Ali, 2026-12-12, chose the rule:
 *
 *   owner   the APPROVER (Ali, or Kes when Kes approves). They work it from their Claude tab, which is what the ticket's
 *           own work rules already say (requestTicket.workRules). The intern stays on the ticket as a follower.
 *   due     OWNER_WORKDAYS working days (Mon-Fri, Central) after the day the owner is assigned.
 *
 * The owner is DERIVED from the request row (approved_by_identity), never stored in a second place. The due date is
 * derived from the moment the sync job assigned the owner (board_ticket_events `owner` key, posted_at), so the board and
 * the Basecamp to-do compute it by this one rule. Known limit: a sync run that straddles Central midnight between its
 * claim and its compute can put the two a day apart.
 *
 * This is not a build trigger. AF4.2's rule is that an approval starts no BUILD (agentChangeRequestNoTrigger.test.ts);
 * naming the person who will do the work is the opposite of starting it automatically.
 */

export const OWNER_WORKDAYS = 3;

/** The Central-time calendar day of an instant, YYYY-MM-DD. Same rule as marketplaceTicket.centralDay. */
export function centralDay(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

const isWeekend = (d: Date): boolean => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** `n` working days after `day` (Mon-Fri). Same rule as marketplaceTicket.addWorkdays. */
export function addWorkdays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (!isWeekend(d)) left -= 1; }
  return d.toISOString().slice(0, 10);
}

/** The due date for an owner assigned at `assignedAt`. */
export function ownerDueOn(assignedAt: Date): string {
  return addWorkdays(centralDay(assignedAt), OWNER_WORKDAYS);
}

/** "Wed 16 Dec" for a YYYY-MM-DD day. */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${d.getUTCDate()} ${d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}`;
}

/** Does this request get an owner? Approved CHANGE requests only: an approved tool gets the build scaffold instead. */
export function needsOwner(kind: string, status: string, decidedBy: string | null | undefined): boolean {
  return kind === 'change' && status === 'approved' && Boolean((decidedBy ?? '').trim());
}

/** The board row's suffix: "owner Ali Muwwakkil · due Wed 16 Dec", or "· assigning" before the sync has run. */
export function ownerContext(ownerName: string, dueOn: string | null): string {
  return dueOn ? `owner ${ownerName} · due ${dayLabel(dueOn)}` : `owner ${ownerName} · assigning`;
}
