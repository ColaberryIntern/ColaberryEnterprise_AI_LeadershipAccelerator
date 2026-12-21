/**
 * The late / silent rule for Ellis task 2 (CC-20261221-wbaz). Pure: no database, no clock.
 *
 * THE RULE (proposed 2026-12-18, approved by Ali 2026-12-21, "thresholds reported with every answer"):
 *   interval  the gap between the schedule's two most recent fire times before now
 *   grace     10% of the interval, at least 5 minutes
 *   late      no recorded run for longer than interval + grace
 *   silent    no recorded run for two full intervals (never sooner than late)
 * e.g. every 30 minutes: late after 35 minutes, silent after 60.
 *
 * WHY THE MOST RECENT GAP: a weekday schedule's gap is 1 day Tue-Fri and 3 days over the weekend.
 * Measuring the gap that ends at the latest fire means Monday morning is judged against the 3-day
 * gap it actually had, not a 1-day gap it never promised.
 *
 * TIME ZONE: the scheduler runs every expression in America/Chicago (aiOpsScheduler.ts,
 * `timezone: 'America/Chicago'`), so fire times are computed there too.
 *
 * NOT THIS RULE: cronHealthAlertService's missed-run alert (2x warning, 4x critical, since 2026-07).
 * That one alerts; this one only answers, so the two do not interact.
 */
import { CronExpressionParser } from 'cron-parser';

export const SCHEDULER_TZ = 'America/Chicago';
export const GRACE_FRACTION = 0.1;
export const MIN_GRACE_MS = 5 * 60_000;

export const RULE_TEXT = 'Late: no recorded run for longer than one interval plus a grace of 10% of the interval (at least '
  + '5 minutes). Silent: no recorded run for two full intervals. The interval is the gap between the schedule\'s two most '
  + 'recent fire times before now, in Central time, the scheduler\'s zone. Approved by Ali on 2026-12-21.';

export interface Thresholds {
  timezone: string;
  /** The schedule's most recent fire time before now. */
  last_expected_fire: string;
  /** The fire before that; the interval is the gap between the two. */
  previous_expected_fire: string;
  interval_ms: number;
  grace_ms: number;
  late_after_ms: number;
  silent_after_ms: number;
}

export type Timeliness = 'on_time' | 'late' | 'silent';

/** The thresholds for one schedule at one moment, or why there are none (bad or one-off expression). */
export function thresholdsFor(schedule: string, now: Date): Thresholds | { error: string } {
  let last: Date;
  let previous: Date;
  try {
    const expr = CronExpressionParser.parse(schedule, { currentDate: now, tz: SCHEDULER_TZ });
    last = expr.prev().toDate();
    previous = expr.prev().toDate();
  } catch (e: unknown) {
    return { error: `The schedule "${schedule}" could not be read as a cron expression (${e instanceof Error ? e.message : 'unknown reason'}).` };
  }
  const interval = last.getTime() - previous.getTime();
  if (!(interval > 0)) return { error: `The schedule "${schedule}" has no repeating interval to judge against.` };
  const grace = Math.max(MIN_GRACE_MS, Math.round(interval * GRACE_FRACTION));
  const late = interval + grace;
  return {
    timezone: SCHEDULER_TZ,
    last_expected_fire: last.toISOString(),
    previous_expected_fire: previous.toISOString(),
    interval_ms: interval,
    grace_ms: grace,
    late_after_ms: late,
    silent_after_ms: Math.max(2 * interval, late),
  };
}

/** How long since the last recorded run, judged against the thresholds. */
export function classify(elapsedMs: number, t: Pick<Thresholds, 'late_after_ms' | 'silent_after_ms'>): Timeliness {
  if (elapsedMs >= t.silent_after_ms) return 'silent';
  if (elapsedMs > t.late_after_ms) return 'late';
  return 'on_time';
}

/** "35 minutes", "7 days 16.8 hours": durations in words for the verdict sentence. */
export function humanDuration(ms: number): string {
  const min = ms / 60_000;
  if (min < 90) return `${Math.round(min)} minute${Math.round(min) === 1 ? '' : 's'}`;
  const hours = min / 60;
  if (hours < 48) return `${Number(hours.toFixed(1))} hours`;
  const days = Math.floor(hours / 24);
  const rest = Number((hours - days * 24).toFixed(1));
  return rest ? `${days} days ${rest} hours` : `${days} days`;
}
