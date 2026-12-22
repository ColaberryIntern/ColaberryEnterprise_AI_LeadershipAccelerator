/**
 * RV2.4: the pure arithmetic behind the Today screen's cash card and 12-week chart. No I/O.
 *
 * Every cash figure uses RV2.1's rule (revenueHubMath.cashInWindow): collected is every `counted`
 * row, refunds are succeeded refund rows by magnitude, net is collected minus refunds, and a row
 * without a date is left out. So the month on the target card, the weeks on the chart and the
 * 30-day net on the flow strip can never disagree about what counts (assumption A15).
 *
 * Weeks run Monday to Sunday in Central time, months are Central calendar months. Day steps land at
 * Central noon before taking that day's midnight, so a 23- or 25-hour DST day never shifts a bound.
 */
import { centralDateKey, centralDayBounds } from '../../maya/centralTime';
import type { RevenueTransaction } from '../../revenuePaymentsService';
import { toCents, type Window } from '../revenueHubMath';

const HOUR = 60 * 60 * 1000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The Central midnight `days` calendar days away from the Central midnight `start` (negative goes back). */
export function stepCentralDays(start: Date, days: number): Date {
  let at = start;
  for (let i = 0; i < Math.abs(days); i += 1) {
    // Around midday of the neighbouring day, whatever either day's length, then that day's midnight.
    at = centralDayBounds(new Date(at.getTime() + (days < 0 ? -12 : 36) * HOUR)).start;
  }
  return at;
}

function ymd(now: Date): { y: number; m: number; d: number; weekday: number } {
  const [y, m, d] = centralDateKey(now).split('-').map(Number);
  // getUTCDay of the calendar date itself: 0 Sunday .. 6 Saturday.
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

export interface Week extends Window { label: string }

/** The last `n` Monday-to-Sunday Central weeks, oldest first; the last one contains `now`. */
export function centralWeeks(now: Date, n = 12): Week[] {
  const today = centralDayBounds(now).start;
  const { weekday } = ymd(now);
  const thisMonday = stepCentralDays(today, -((weekday + 6) % 7));
  const mondays: Date[] = [];
  for (let i = n - 1; i >= -1; i -= 1) mondays.push(stepCentralDays(thisMonday, -7 * i));
  const weeks: Week[] = [];
  for (let i = 0; i < n; i += 1) {
    const { m, d } = ymd(new Date(mondays[i].getTime() + 12 * HOUR));
    weeks.push({ start: mondays[i], end: mondays[i + 1], label: `${SHORT[m - 1]} ${d}` });
  }
  return weeks;
}

export interface Month extends Window { label: string; daysInMonth: number; daysLeft: number }

/** The Central calendar month containing `now`. `daysLeft` counts today. */
export function centralMonth(now: Date): Month {
  const { y, m, d } = ymd(now);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = stepCentralDays(centralDayBounds(now).start, -(d - 1));
  const end = stepCentralDays(start, daysInMonth);
  return { start, end, label: MONTHS[m - 1], daysInMonth, daysLeft: daysInMonth - d + 1 };
}

export interface WeekCash { start: string; end: string; label: string; membershipsCents: number; depositsCents: number; refundsCents: number }

/** Each week's memberships, deposits and refunds, by the RV2.1 cash rule. */
export function weeklyCash(rows: readonly RevenueTransaction[], weeks: readonly Week[]): WeekCash[] {
  const out = weeks.map((w) => ({ start: w.start.toISOString(), end: w.end.toISOString(), label: w.label, membershipsCents: 0, depositsCents: 0, refundsCents: 0 }));
  for (const r of rows) {
    if (!r.date) continue;
    const t = Date.parse(r.date);
    if (Number.isNaN(t)) continue;
    const i = weeks.findIndex((w) => t >= w.start.getTime() && t < w.end.getTime());
    if (i < 0) continue;
    if (r.type === 'refund') {
      if (r.status === 'succeeded') out[i].refundsCents += toCents(Math.abs(r.amount));
    } else if (r.counted) {
      if (r.type === 'membership') out[i].membershipsCents += toCents(r.amount);
      else out[i].depositsCents += toCents(r.amount);
    }
  }
  return out;
}

export type TargetProgress =
  | { state: 'unset' }
  | { state: 'met'; targetCents: number; netCents: number }
  | { state: 'short'; targetCents: number; netCents: number; gapCents: number; perDayCents: number };

/** Where the month stands against its target. The per-day figure rounds up, so it never understates. */
export function targetProgress(netCents: number, targetDollars: number | null, daysLeft: number): TargetProgress {
  if (targetDollars === null) return { state: 'unset' };
  const targetCents = targetDollars * 100;
  if (netCents >= targetCents) return { state: 'met', targetCents, netCents };
  const gapCents = targetCents - netCents;
  return { state: 'short', targetCents, netCents, gapCents, perDayCents: Math.ceil(gapCents / Math.max(1, daysLeft)) };
}
