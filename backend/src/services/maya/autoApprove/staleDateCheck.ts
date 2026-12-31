import { centralClock, centralDateKey } from '../centralTime';

/**
 * Does a queued message talk about a day that is no longer true?
 *
 * WHY. A message composed on Monday that says "join us today" or "the session on December 21" is
 * correct on Monday and wrong on Tuesday. Nothing in the queue knew that: the validator checks that
 * a date is GROUNDED in a fact, not that it is still in the future, and no send guard reads the
 * text. Measured 2026-12-21 on the 40 newest pending Explorer messages: 21 named a date or a day
 * ("december 21" x17, "monday" x15, "today" x6, "this week" x4). A person approving one at a time
 * catches this by reading. An automatic approver cannot read, so it must refuse instead.
 *
 * THE RULE, deliberately strict because a refusal costs nothing (the message stays in the queue for
 * a person) and a wrong send cannot be taken back:
 *
 *   1. An explicit calendar date ("December 21", "Dec 21st, 2026", "12/21") that falls BEFORE today
 *      (Central) refuses.
 *   1b. TODAY, named by date ("December 22") or by weekday ("on Tuesday"), refuses unless a time
 *      follows it that is still at least 30 minutes ahead (added 2026-12-22). Drafts are composed
 *      around 3 AM and auto-sends start at 8: that day all 160 pending Explorer messages advertised
 *      "Tuesday ... at 10:00 AM CT", a session that was over by the time most would have sent. No
 *      time named means no way to know, so it waits for a person.
 *   1c. A weekday EARLIER in this week than today ("Monday" read on a Tuesday) refuses, even in a
 *      message written today, unless it says "next Monday": in a "your week" message it is a day
 *      that has passed. EXCEPT a weekday followed by its own matching date ("Monday, January 4"):
 *      the date decides, under rules 1 and 1b (added 2026-12-31).
 *   2. A word whose meaning depends on the day it was written ("today", "tonight", "tomorrow",
 *      "this week", a weekday name...) refuses unless the message was composed TODAY (Central).
 *      Composed today, "tomorrow" still means what the writer meant.
 *
 * Pure. No clock and no database: `now` and the compose time come in, so every case is testable.
 */

export type StaleDateRefusal =
  | 'names_a_past_date' | 'names_today' | 'names_a_past_weekday' | 'relative_day_from_an_earlier_day';

export interface StaleDateVerdict {
  ok: boolean;
  refusal?: StaleDateRefusal;
  /** The phrase that refused, lowercased, for the log and the screen. Never the whole message. */
  phrase?: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

const NAMED_DATE = new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi');
const NUMERIC_DATE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/g;
const RELATIVE_DAY = /\b(today|tonight|tomorrow|yesterday|this (?:week|weekend|morning|afternoon|evening)|next week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const WEEKDAY_RE = /\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi;
/** A clock time shortly after a day mention: "at 10:00 AM", "10 am", "9:30pm". */
const TIME_AFTER = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i;
const AHEAD_MINUTES = 30;

/** Monday = 0 ... Sunday = 6, for the Central calendar day of `at`. */
function centralWeekday(at: Date): number {
  const c = centralClock(at);
  return (new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay() + 6) % 7;
}

/** A calendar date written right after a weekday: "Monday, January 4", "Monday Jan 4th", "Monday, 1/4". */
const DATE_RIGHT_AFTER = new RegExp(`^,?\\s+(?:(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b|(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2}|\\d{4}))?\\b)`, 'i');

/**
 * Does the weekday ending at `end` carry its own calendar date, and is that date really that
 * weekday? Then the DATE decides, and the date rules above already refused it if it is past or
 * today without a time still ahead. Found 2026-12-31: all 15 held drafts said "Monday, January 4
 * at 6:30 PM CT" on a Thursday, four days AHEAD, and were refused as a past weekday. A weekday
 * that disagrees with its date ("Tuesday, January 4") is not trusted and stays on the strict rule.
 */
function weekdayCarriesItsDate(text: string, end: number, weekday: number, composedKey: string): boolean {
  const m = text.slice(end, end + 40).match(DATE_RIGHT_AFTER);
  if (!m) return false;
  const key = m[1]
    ? resolveKey(MONTHS[m[1].toLowerCase()], Number(m[2]), fullYear(m[3]), composedKey)
    : resolveKey(Number(m[4]), Number(m[5]), fullYear(m[6]), composedKey);
  if (!key) return false;
  const [y, mo, d] = key.split('-').map(Number);
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (real.getUTCMonth() !== mo - 1) return false; // "February 31" is not a date
  return (real.getUTCDay() + 6) % 7 === weekday;
}

/** Is the first clock time within 80 characters after `index` still comfortably ahead of now? */
function sameDayTimeStillAhead(text: string, index: number, now: Date): boolean {
  const m = text.slice(index, index + 80).match(TIME_AFTER);
  if (!m) return false;
  let hour = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'p') hour += 12;
  const minutes = hour * 60 + Number(m[2] ?? 0);
  const c = centralClock(now);
  return minutes - (c.hour * 60 + c.minute) >= AHEAD_MINUTES;
}

/** Visible text only: tags and entities out, whitespace collapsed. */
export function visibleText(html: string): string {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `YYYY-MM-DD` for a month/day, choosing the year the writer most plausibly meant. */
function resolveKey(month: number, day: number, year: number | null, composedKey: string): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (year !== null) return `${year}-${pad(month)}-${pad(day)}`;
  // No year: the compose year, unless that lands more than ~2 months before the compose day, in
  // which case the writer meant next year ("January 5" written on December 28).
  const composedYear = Number(composedKey.slice(0, 4));
  const sameYear = `${composedYear}-${pad(month)}-${pad(day)}`;
  const composedMonth = Number(composedKey.slice(5, 7));
  return month < composedMonth - 2 ? `${composedYear + 1}-${pad(month)}-${pad(day)}` : sameYear;
}

function fullYear(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return raw.length === 2 ? 2000 + n : n;
}

export function checkStaleDates(
  input: { subject: string | null; body: string; composedAt: Date },
  now: Date,
): StaleDateVerdict {
  const text = `${input.subject ?? ''} ${visibleText(input.body)}`;
  const todayKey = centralDateKey(now);
  const composedKey = centralDateKey(input.composedAt);

  for (const m of text.matchAll(NAMED_DATE)) {
    const key = resolveKey(MONTHS[m[1].toLowerCase()], Number(m[2]), fullYear(m[3]), composedKey);
    if (key && key < todayKey) return { ok: false, refusal: 'names_a_past_date', phrase: m[0].toLowerCase() };
    if (key && key === todayKey && !sameDayTimeStillAhead(text, m.index ?? 0, now)) {
      return { ok: false, refusal: 'names_today', phrase: m[0].toLowerCase() };
    }
  }
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const key = resolveKey(Number(m[1]), Number(m[2]), fullYear(m[3]), composedKey);
    if (key && key < todayKey) return { ok: false, refusal: 'names_a_past_date', phrase: m[0].toLowerCase() };
    if (key && key === todayKey && !sameDayTimeStillAhead(text, m.index ?? 0, now)) {
      return { ok: false, refusal: 'names_today', phrase: m[0].toLowerCase() };
    }
  }
  if (composedKey !== todayKey) {
    const rel = text.match(RELATIVE_DAY);
    if (rel) return { ok: false, refusal: 'relative_day_from_an_earlier_day', phrase: rel[0].toLowerCase() };
  }
  const today = centralWeekday(now);
  for (const m of text.matchAll(WEEKDAY_RE)) {
    if (m[1]) continue; // "next Monday" is ahead by construction
    const day = WEEKDAYS.indexOf(m[2].toLowerCase());
    // "Monday, January 4": the date was judged above, so the weekday adds nothing to judge.
    if (weekdayCarriesItsDate(text, (m.index ?? 0) + m[0].length, day, composedKey)) continue;
    if (day < today) return { ok: false, refusal: 'names_a_past_weekday', phrase: m[0].toLowerCase() };
    if (day === today && !sameDayTimeStillAhead(text, m.index ?? 0, now)) {
      return { ok: false, refusal: 'names_today', phrase: m[0].toLowerCase() };
    }
  }
  return { ok: true };
}
