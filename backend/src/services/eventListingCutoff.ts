import { centralClock, centralDayBounds } from './maya/centralTime';

/**
 * The earliest start time an event may have to be LISTED in an email Maya composes now.
 *
 * WHY (Ali, 2026-12-22). Explorer drafts are composed overnight (about 3 AM Central) and leave
 * only when they are approved, by a person or by auto-approval, at any time in the 8:00 to 19:00
 * Central send window. Listing every event after the COMPOSE time put that morning's 10:00 AM
 * session into all 160 drafts of 22 December, and by noon every one of them advertised something
 * that was over. An event is therefore listed only if it starts after the send window CLOSES on
 * the compose day: whenever that day the message leaves, nothing in it has happened yet.
 *
 * The cost is that a "plan your week" composed on a Monday leaves out Monday's daytime sessions.
 * That is the trade Ali chose: an email about the past is worse than one that skips a day.
 *
 * A draft that waits past its compose day is caught at send time instead, by the auto-approval
 * stale-date check (today's events need a time still ahead; earlier weekdays refuse).
 */

/**
 * The hour (Central) the send window closes. Must equal `SEND_WINDOW_END_HOUR` in
 * `maya/outboundPacing.ts`; a test pins the two together. Not imported, to keep this module (and
 * `openHouseBrain`, which uses it) free of the outbound queue's model imports.
 */
export const SEND_DAY_CLOSES_HOUR_CT = 19;

/** `hour`:00 Central on the Central calendar day of `now`, as an instant (correct on DST days). */
export function centralHourOn(now: Date, hour: number): Date {
  const { start } = centralDayBounds(now);
  let at = new Date(start.getTime() + hour * 3_600_000);
  // On a DST transition day the day is 23 or 25 hours long, so step until the wall clock agrees.
  for (let i = 0; i < 2 && centralClock(at).hour !== hour; i += 1) {
    at = new Date(at.getTime() + (centralClock(at).hour < hour ? 1 : -1) * 3_600_000);
  }
  return at;
}

/** Events must start strictly after this instant to be listed. Never earlier than `now`. */
export function earliestListableEventStart(now: Date = new Date()): Date {
  const close = centralHourOn(now, SEND_DAY_CLOSES_HOUR_CT);
  return close.getTime() > now.getTime() ? close : now;
}
