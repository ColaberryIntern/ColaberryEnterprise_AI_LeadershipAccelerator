import { centralDateKey } from '../centralTime';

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
 *   1b. An explicit date that IS today refuses too (added 2026-12-22). Drafts are composed around
 *      3 AM and auto-sends start at 8, so "Tuesday, December 22 at 10:00 AM" written at 3 AM was
 *      already over when it would have sent at noon: measured that day, 117 of 160 pending Explorer
 *      messages advertised a 10 AM session that had ended. The check has no clock for event times,
 *      so a same-day date waits for a person, who can see whether it is still ahead.
 *   2. A word whose meaning depends on the day it was written ("today", "tonight", "tomorrow",
 *      "this week", a weekday name...) refuses unless the message was composed TODAY (Central).
 *      Composed today, "tomorrow" still means what the writer meant.
 *
 * Pure. No clock and no database: `now` and the compose time come in, so every case is testable.
 */

export type StaleDateRefusal = 'names_a_past_date' | 'names_today' | 'relative_day_from_an_earlier_day';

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
    if (key && key === todayKey) return { ok: false, refusal: 'names_today', phrase: m[0].toLowerCase() };
  }
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const key = resolveKey(Number(m[1]), Number(m[2]), fullYear(m[3]), composedKey);
    if (key && key < todayKey) return { ok: false, refusal: 'names_a_past_date', phrase: m[0].toLowerCase() };
    if (key && key === todayKey) return { ok: false, refusal: 'names_today', phrase: m[0].toLowerCase() };
  }
  if (composedKey !== todayKey) {
    const rel = text.match(RELATIVE_DAY);
    if (rel) return { ok: false, refusal: 'relative_day_from_an_earlier_day', phrase: rel[0].toLowerCase() };
  }
  return { ok: true };
}
