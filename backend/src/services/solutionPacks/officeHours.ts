/**
 * Is the agency's office open right now? (Solution Packs acceptance fix, 2026-12-30.)
 *
 * Why this exists: the demo prompt used to give the model the clock and the office hours and ask it to compare them.
 * In the insurance pack's acceptance run the model ignored that 4 times out of 4 at 9 PM, so the after-hours framing
 * never appeared. The comparison is arithmetic, so it is done here, deterministically, and the prompt states the
 * answer ("the office is closed right now") instead of asking for it.
 *
 * PURE: the clock is an argument. Office hours are free text from the try-it form or the agency's site, so parsing is
 * best effort and covers the common shapes ("Mon to Fri 9 to 5", "Mon-Fri 9am-5pm", "Monday through Friday 8:30 AM -
 * 5:30 PM", "Weekdays 9-5, Sat 10-2"). Anything it cannot read falls back to a conservative clock rule: before 7 AM,
 * from 7 PM, or on a Sunday counts as closed; otherwise "unknown" and the model is told to compare as before.
 *
 * Failure modes handled: unknown or empty hours (fallback), hours with no days (taken as every day), an end time
 * written without am/pm that is earlier than the start ("9 to 5" means 5 PM), noon and midnight. Not handled: holidays,
 * split shifts inside one day, time zones other than Central (the demo runs in Central time).
 */
export type OfficeStatus = 'open' | 'closed' | 'unknown';

const DAY_NAMES: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const DAY = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const TIME = '(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?';
const RANGE_SEP = '\\s*(?:-|\u2013|to|through|thru|until)\\s*';
const DAY_RANGE = new RegExp(`\\b${DAY}\\b${RANGE_SEP}\\b${DAY}\\b`, 'i');
const SINGLE_DAY = new RegExp(`\\b${DAY}\\b`, 'gi');
const TIME_RANGE = new RegExp(`${TIME}${RANGE_SEP}${TIME}`, 'gi');
const HAS_DAY_WORD = new RegExp(`\\b${DAY}\\b|\\bweekdays?\\b|\\bm-f\\b|\\bdaily\\b|\\bevery day\\b|\\b7 days\\b`, 'i');

interface Segment { days: Set<number>; open: number; close: number }

/** Minutes since midnight for one written time; `meridiem` may be missing. */
function minutes(h: string, m: string | undefined, meridiem: string | undefined): number {
  let hour = Number(h) % 12;
  if (meridiem && /p/i.test(meridiem)) hour += 12;
  if (!meridiem && Number(h) === 12) hour = 12;
  return hour * 60 + Number(m ?? 0);
}

function daysOf(text: string): Set<number> {
  const lower = text.toLowerCase();
  if (/\b(daily|every day|7 days)\b/.test(lower)) return new Set([0, 1, 2, 3, 4, 5, 6]);
  if (/\bweekdays?\b|\bm-f\b/.test(lower)) return new Set([1, 2, 3, 4, 5]);
  const range = DAY_RANGE.exec(text);
  if (range) {
    const from = DAY_NAMES[range[1].toLowerCase()];
    const to = DAY_NAMES[range[2].toLowerCase()];
    const days = new Set<number>();
    for (let d = from; ; d = (d + 1) % 7) { days.add(d); if (d === to) break; }
    return days;
  }
  const singles = [...text.matchAll(SINGLE_DAY)].map((m) => DAY_NAMES[m[1].toLowerCase()]);
  return new Set(singles.length ? singles : [0, 1, 2, 3, 4, 5, 6]);
}

/** The segments a free-text office-hours line describes; empty when none can be read. Pure. */
export function parseOfficeHours(text: string | null | undefined): Segment[] {
  if (!text || !text.trim()) return [];
  const out: Segment[] = [];
  const ranges = [...text.matchAll(TIME_RANGE)];
  ranges.forEach((t, i) => {
    // The days for a time range are written before it ("Mon-Fri 9-5"), or after it when nothing is ("9-5 Mon-Fri").
    const before = text.slice(i ? ranges[i - 1].index! + ranges[i - 1][0].length : 0, t.index);
    const after = text.slice(t.index! + t[0].length, i + 1 < ranges.length ? ranges[i + 1].index : text.length);
    const dayText = HAS_DAY_WORD.test(before) ? before : HAS_DAY_WORD.test(after) && ranges.length === 1 ? after : before;
    // An opening time with no am/pm takes the closing one's when it reads earlier ("1-5pm"), else the other half ("9-5pm").
    const openMeridiem = t[3] ?? (t[6] ? (Number(t[1]) <= Number(t[4]) && Number(t[1]) !== 12 ? t[6] : /p/i.test(t[6]) ? 'am' : 'pm') : undefined);
    const open = minutes(t[1], t[2], openMeridiem);
    let close = minutes(t[4], t[5], t[6]);
    if (!t[6] && close <= open) close += 12 * 60;
    if (close <= open) return;
    out.push({ days: daysOf(dayText), open, close });
  });
  return out;
}

/** Weekday (0 = Sunday) and minutes since midnight in `timeZone`. */
export function clockIn(now: Date, timeZone: string): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  return { day: DAY_NAMES[get('weekday').toLowerCase()] ?? 0, minute: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}

/** Open, closed or unknown right now. Pure. */
export function officeStatus(officeHours: string | null | undefined, now: Date, timeZone: string): OfficeStatus {
  const { day, minute } = clockIn(now, timeZone);
  const segments = parseOfficeHours(officeHours);
  if (segments.length) return segments.some((s) => s.days.has(day) && minute >= s.open && minute < s.close) ? 'open' : 'closed';
  if (day === 0 || minute < 7 * 60 || minute >= 19 * 60) return 'closed';
  return 'unknown';
}
