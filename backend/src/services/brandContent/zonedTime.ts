/**
 * Wall-clock time in a named zone to UTC, with no date library (the backend has none).
 *
 * The zone offset at an instant comes from Intl, so daylight saving is the platform's tz database,
 * not a hand-written rule. A wall time that does not exist (the spring-forward gap) resolves to
 * the instant one offset later, and an ambiguous one (fall-back) to the earlier instant: the
 * slots here (07:45, 12:15) are never in either window, and the tests pin both DST weeks.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Milliseconds to add to UTC to get local wall time at `utcMs` in `timeZone`. */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `localDate` YYYY-MM-DD and `localTime` HH:MM in `timeZone`, as a UTC Date. */
export function zonedToUtc(localDate: string, localTime: string, timeZone: string): Date {
  const d = DATE_RE.exec(localDate);
  const t = TIME_RE.exec(localTime);
  if (!d) throw new RangeError(`Invalid local date "${localDate}" (expected YYYY-MM-DD)`);
  if (!t) throw new RangeError(`Invalid local time "${localTime}" (expected HH:MM)`);
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  // Guess with the offset at the wall time read as UTC, then check the guess against the offset
  // actually in force at that instant. Agreement means the guess is right; otherwise use the
  // offset in force at the guess (this only happens within hours of a DST change).
  const guessOffset = zoneOffsetMs(wall, timeZone);
  const first = wall - guessOffset;
  const actualOffset = zoneOffsetMs(first, timeZone);
  if (actualOffset === guessOffset) return new Date(first);
  const second = wall - actualOffset;
  return new Date(zoneOffsetMs(second, timeZone) === actualOffset ? second : first);
}

/** YYYY-MM-DD plus `days` (calendar arithmetic in UTC, so no DST effect). */
export function addDays(localDate: string, days: number): string {
  const d = DATE_RE.exec(localDate);
  if (!d) throw new RangeError(`Invalid local date "${localDate}" (expected YYYY-MM-DD)`);
  return new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + days)).toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. */
export function isoWeekday(localDate: string): number {
  const d = DATE_RE.exec(localDate);
  if (!d) throw new RangeError(`Invalid local date "${localDate}" (expected YYYY-MM-DD)`);
  return (new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]))).getUTCDay() + 6) % 7;
}
