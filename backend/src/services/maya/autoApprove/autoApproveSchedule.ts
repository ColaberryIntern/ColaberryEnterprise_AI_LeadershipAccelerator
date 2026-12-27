import { centralClock } from '../centralTime';

/**
 * WHEN auto-approval may send: which days, how often it looks, and how the day's sends are spread.
 *
 * Ali, 2026-12-22: *"at 3 per day, when would it start and end. Can that be in the settings. Days of
 * the week etc... How does it know when to turn on and how often does it updated. All should be
 * configurable."* Before this, a cap of 3 sent at 8:00, 8:05 and 8:10 and then nothing all day.
 *
 * Every dial here only TIGHTENS what the agreed rules allow (8:00-19:00 Central, 1 minute apart for
 * Explorer auto-sends, at most 660 a day): fewer days, fewer looks, sends further apart. The pacing rule in
 * `outboundPacing.ts` still runs on every send underneath, unchanged.
 *
 * Pure: no clock, no database. Every function takes `now`.
 */

/** 0 = Sunday ... 6 = Saturday, as a person in Chicago reads the date. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const ALL_WEEKDAYS: readonly Weekday[] = Object.freeze([0, 1, 2, 3, 4, 5, 6]);
export const WEEKDAY_NAMES = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

/**
 * The cron fires every minute; a slower check is "only act on every Nth firing". It was 5 until
 * Ali chose Explorer auto-sends "1 minute apart" (2026-12-26) to reach every Explorer every 3 days.
 */
export const TICK_MINUTES = 1;

export interface ScheduleDials {
  activeDays: readonly number[];
  checkEveryMinutes: number;
  spreadEvenly: boolean;
  dailyCap: number;
  windowStartHour: number;
  windowEndHour: number;
}

/** The weekday on the Chicago calendar. */
export function centralWeekday(now: Date): Weekday {
  const c = centralClock(now);
  return new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay() as Weekday;
}

/** Valid weekday numbers, deduplicated and sorted. An empty list is kept: it means "no days", so nothing sends. */
export function normalizeDays(raw: unknown, fallback: readonly number[] = ALL_WEEKDAYS): number[] {
  if (!Array.isArray(raw)) return [...fallback];
  const ok = raw.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
  return [...new Set(ok)].sort((a, b) => a - b);
}

export function isActiveDay(now: Date, days: readonly number[]): boolean {
  return days.includes(centralWeekday(now));
}

/** Minutes since midnight on the Chicago clock. */
function centralMinuteOfDay(now: Date): number {
  const c = centralClock(now);
  return c.hour * 60 + c.minute;
}

/**
 * Is this cron firing one the "check every N minutes" dial lets act? Counted from the window's
 * opening, so a 30-minute check looks at 8:00, 8:30, 9:00... The firing is rounded down to its
 * minute so a tick that starts a few seconds late still counts.
 */
export function isCheckTick(now: Date, windowStartHour: number, checkEveryMinutes: number): boolean {
  const every = Math.max(TICK_MINUTES, checkEveryMinutes);
  const slot = Math.floor(centralMinuteOfDay(now) / TICK_MINUTES) * TICK_MINUTES;
  const since = slot - windowStartHour * 60;
  return since >= 0 && since % every === 0;
}

/**
 * When the Nth send of the day (0-based) may go, as minutes since Chicago midnight. Spread evenly,
 * send k opens at start + k * (window / cap), rounded down to the minute: cap 3 over 8:00-19:00
 * opens at 8:00, 11:40 and 15:20. Not spread, every send opens at the window's start.
 */
export function slotOpensAtMinute(k: number, d: ScheduleDials): number {
  const start = d.windowStartHour * 60;
  if (!d.spreadEvenly) return start;
  const span = (d.windowEndHour - d.windowStartHour) * 60;
  const raw = start + (k * span) / Math.max(1, d.dailyCap);
  return Math.floor(raw / TICK_MINUTES) * TICK_MINUTES;
}

/** May the next send go now, given how many went today? */
export function slotIsOpen(now: Date, sentToday: number, d: ScheduleDials): boolean {
  return centralMinuteOfDay(now) >= slotOpensAtMinute(sentToday, d);
}

/** "8:00 AM", "3:20 PM": for the panel and the decision note. */
export function minuteLabel(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The day's plan, in words a person can check: the earliest time each send may go. */
export function plannedSendTimes(d: ScheduleDials): string[] {
  return Array.from({ length: d.dailyCap }, (_, k) => minuteLabel(slotOpensAtMinute(k, d)));
}
