/**
 * Central time, computed rather than assumed.
 *
 * WHY THIS IS ITS OWN MODULE. The pacing rules are stated in Central time because that is the
 * timezone every operating rule in this repo is written in, and because a "daily ceiling" and a
 * "send window" are meaningless without a definition of which day and whose clock. Two separate
 * callers needing the same answer is the threshold for lifting it out, and the alternative - each
 * caller doing its own `new Date()` arithmetic with a hardcoded -6 - is wrong for eight months of
 * the year and silently wrong for two days of it.
 *
 * NO NEW DEPENDENCY. `Intl.DateTimeFormat` with an IANA zone is in the Node runtime this repo
 * already ships, and it carries the real DST rules. A hardcoded offset does not.
 */

export const CENTRAL_ZONE = 'America/Chicago';

export interface CentralClock {
  /** Calendar year, month (1-12) and day as a person in Chicago would read them. */
  year: number;
  month: number;
  day: number;
  /** Hour 0-23, minute, second on that clock. */
  hour: number;
  minute: number;
  second: number;
}

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: CENTRAL_ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/**
 * What the clock on the wall in Chicago says at this instant.
 *
 * The `% 24` on the hour is not cosmetic. With `hour12: false`, `en-US` formats midnight as hour
 * `24`, not `00`, so without it every send between 12:00 AM and 12:59 AM Central would be read as
 * hour 24 - outside any sane send window, and outside the wrong end of it.
 */
export function centralClock(at: Date): CentralClock {
  const p: Record<string, string> = {};
  for (const part of PARTS.formatToParts(at)) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

/**
 * The UTC instants that bound the Central calendar day containing `at`.
 *
 * Derived from the offset Chicago is actually running at this instant, rather than from a
 * constant, so it is correct in both CST and CDT. The end is computed as the start plus the
 * length of the day measured the same way, which keeps the two DST-transition days honest: the
 * spring day really is 23 hours long and the autumn one really is 25, and a ceiling that assumed
 * 24 would either let one extra send through or refuse a legitimate one.
 */
export function centralDayBounds(at: Date): { start: Date; end: Date } {
  const start = centralMidnightUtc(at);
  // A full day forward from the start lands inside the NEXT Central day in every case, including
  // both transition days, so taking that day's own midnight gives the true end of this one.
  const nextDayish = new Date(start.getTime() + 36 * 60 * 60 * 1000);
  const end = centralMidnightUtc(nextDayish);
  return { start, end };
}

/** The zone's offset from UTC at one instant, in milliseconds (negative, west of Greenwich). */
function offsetAt(at: Date): number {
  const c = centralClock(at);
  // `Date.UTC` of the wall-clock reading, minus the real instant, is the offset at that instant.
  return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second)
    - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The UTC instant at which the Central calendar day containing `at` began.
 *
 * SOLVED BY CORRECTION, NOT BY ONE SUBTRACTION, AND THE DIFFERENCE IS A REAL BUG THIS HAD.
 *
 * The obvious version takes the offset at `at` and subtracts it from the wall-clock midnight.
 * That is wrong on exactly the two days of the year when the offset at midnight is not the offset
 * now. On 2026-03-08, read from the afternoon, Chicago is on CDT and the naive answer puts
 * midnight at 05:00Z; the day really began at 06:00Z, because the clocks did not go forward until
 * 2 AM. On 2026-11-01 it is wrong the other way. Both were caught by `centralTime.test.ts`, which
 * was written for them before this function was trusted.
 *
 * So the first guess is corrected against what the clock actually reads there: re-read the zone at
 * the guess, measure how far that reading is from midnight, and shift by exactly that much. One
 * correction is always enough for a one-hour transition; the loop runs up to three times so a
 * zone with a stranger rule could not silently return a half-corrected answer.
 */
function centralMidnightUtc(at: Date): Date {
  const c = centralClock(at);
  const wallMidnight = Date.UTC(c.year, c.month - 1, c.day);
  let guess = wallMidnight - offsetAt(at);

  for (let i = 0; i < 3; i += 1) {
    const g = centralClock(new Date(guess));
    const drift = Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute, g.second) - wallMidnight;
    if (drift === 0) break;
    guess -= drift;
  }
  return new Date(guess);
}

/** `2026-12-04`, the Central calendar date. The key a per-day count is grouped on. */
export function centralDateKey(at: Date): string {
  const c = centralClock(at);
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
}

/** `Dec 4, 2026, 1:40 PM CT`. One format, so two screens cannot disagree about a timestamp. */
export function formatCentral(at: Date): string {
  return `${at.toLocaleString('en-US', { timeZone: CENTRAL_ZONE })} CT`;
}
