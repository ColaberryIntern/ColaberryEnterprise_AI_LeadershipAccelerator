/**
 * A holiday greeting in Maya's Explorer emails, on the holiday and only on it.
 *
 * Ali, 2026-12-24, asked whether to pause sending on Christmas Day: *"No - just include a Merry
 * Xmas for the holidays or any other holiday for that matter."*
 *
 * HOW IT IS USED
 *   - Compose: `withHolidayGreeting` appends one closing line to a draft written for a holiday
 *     day, BEFORE the draft is stored, so the person reviewing and the auto-approver see exactly
 *     the bytes that send. Nothing is added at send time.
 *   - Auto-approval: `staleHolidayGreeting` refuses a draft whose greeting no longer matches the
 *     day it would send (a Christmas draft still queued on the 26th waits for a person), the same
 *     way a past date is refused.
 *
 * THE LIST is the one place to add or change a holiday. Dates are read on the Chicago calendar.
 * No exclamation mark: the published Colaberry Training voice forbids them.
 *
 * Pure: every function takes the date.
 */

export interface Holiday {
  key: string;
  /** The words written into the email, and the words the stale check looks for. */
  greeting: string;
  /** The Chicago calendar days (YYYY-MM-DD) the greeting is right for, in a given year. */
  days: (year: number) => string[];
}

const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The nth (1-based) given weekday (0 = Sunday) of a month. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return ymd(year, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}

export const HOLIDAYS: readonly Holiday[] = Object.freeze([
  { key: 'new_year', greeting: 'Happy New Year', days: (y) => [ymd(y, 1, 1), ymd(y, 12, 31)] },
  { key: 'independence_day', greeting: 'Happy Fourth of July', days: (y) => [ymd(y, 7, 4)] },
  { key: 'labor_day', greeting: 'Happy Labor Day', days: (y) => [nthWeekday(y, 9, 1, 1)] },
  { key: 'thanksgiving', greeting: 'Happy Thanksgiving', days: (y) => [nthWeekday(y, 11, 4, 4)] },
  { key: 'christmas', greeting: 'Merry Christmas', days: (y) => [ymd(y, 12, 24), ymd(y, 12, 25)] },
]);

/** The Chicago calendar day of an instant, as YYYY-MM-DD. */
export function centralYmd(at: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  return p.slice(0, 10);
}

/** The holiday a Chicago calendar day falls on, or null. */
export function holidayOn(day: string): Holiday | null {
  const year = Number(day.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  return HOLIDAYS.find((h) => h.days(year).includes(day)) ?? null;
}

const stripTags = (html: string) => html.replace(/<[^>]+>/g, ' ');

/**
 * The draft body with one closing greeting added, when `day` is a holiday and the text does not
 * already say it. The line goes last, so it reads as a sign-off before the signature block.
 */
export function withHolidayGreeting(html: string, day: string): string {
  const h = holidayOn(day);
  if (!h) return html;
  if (stripTags(html).toLowerCase().includes(h.greeting.toLowerCase())) return html;
  return `${html}<p>${h.greeting} from all of us at Colaberry.</p>`;
}

/**
 * The greeting in this text that is wrong for `today`, or null. A greeting is right only on its
 * holiday's own days, so "Merry Christmas" is refused on the 26th and "Happy New Year" on the 30th.
 */
export function staleHolidayGreeting(text: string, today: string): string | null {
  const plain = stripTags(text).toLowerCase();
  const right = holidayOn(today);
  for (const h of HOLIDAYS) {
    if (plain.includes(h.greeting.toLowerCase()) && right?.key !== h.key) return h.greeting.toLowerCase();
  }
  return null;
}
