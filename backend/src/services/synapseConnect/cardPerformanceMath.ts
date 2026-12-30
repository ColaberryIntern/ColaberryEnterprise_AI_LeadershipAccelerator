import type { DayRow, KpiChange, RoiStatus } from './cardPerformanceTypes';

/**
 * Small pure helpers for the card performance report: ROI, sums that keep missing as missing, rates, change against
 * the previous window, and the zero-filled day series. No I/O. Unit tested in __tests__/cardPerformanceShape.test.ts.
 */

/** ROI and why it is or is not shown. Never computes a figure from a missing half. */
export function roiOf(revenueCents: number | null, costCents: number | null): { roi: number | null; roi_status: RoiStatus } {
  if (costCents === null) return { roi: null, roi_status: 'add_cost' };
  if (revenueCents === null) return { roi: null, roi_status: 'no_revenue' };
  if (costCents === 0) return { roi: null, roi_status: 'no_cost' };
  return { roi: Math.round(((revenueCents - costCents) / costCents) * 10) / 10, roi_status: 'ok' };
}

/** Sum of the known values; null when none is known (missing stays missing, it never becomes zero). */
export function sumKnown(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/** part / whole as a percent with one decimal; null when the whole is zero (no rate, not 0%). */
export function ratePct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

/**
 * Change against the previous window of the same length.
 * - either side unknown: none (no arrow);
 * - previous 0 and current 0: flat, 0%;
 * - previous 0 and current above 0: up, change_pct null (a percent of zero is not a number; the page says "new");
 * - otherwise (current - previous) / |previous|, whole percent.
 */
export function changeOf(current: number | null, previous: number | null): KpiChange {
  if (current === null || previous === null) return { previous, change_pct: null, direction: 'none' };
  if (previous === 0) return current === 0 ? { previous, change_pct: 0, direction: 'flat' } : { previous, change_pct: null, direction: current > 0 ? 'up' : 'down' };
  const pct = Math.round(((current - previous) / Math.abs(previous)) * 100);
  return { previous, change_pct: pct, direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}

export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * One row per Central day from `from` through `today`, zero-filled: visits (card sessions opened that day) split by
 * source slug, leads first seen that day, and the day's lead rate.
 */
export function zeroFillDays(
  from: string, today: string, sessions: ReadonlyArray<{ day: string; source_id: string }>, slugById: ReadonlyMap<string, string>,
  leadDays: ReadonlyArray<string> = [],
): DayRow[] {
  const rows: DayRow[] = [];
  for (let day = from, guard = 0; day <= today && guard < 400; day = addDays(day, 1), guard += 1) rows.push({ day, total: 0, leads: 0, lead_rate_pct: null, by_source: {} });
  const byDay = new Map(rows.map((r) => [r.day, r]));
  for (const s of sessions) {
    const row = byDay.get(s.day);
    if (!row) continue;
    const slug = slugById.get(s.source_id) ?? 'unknown';
    row.total += 1;
    row.by_source[slug] = (row.by_source[slug] ?? 0) + 1;
  }
  for (const d of leadDays) { const row = byDay.get(d); if (row) row.leads += 1; }
  for (const r of rows) r.lead_rate_pct = ratePct(r.leads, r.total);
  return rows;
}
