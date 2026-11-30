/**
 * Report periods (AO8.1). PURE. Every period is a run of Central calendar days, named by a stable key:
 *   daily    D2026-11-29                 that Central day
 *   weekly   W2026-11-23                 Monday to Sunday, keyed by its Monday
 *   monthly  M2026-11                    the calendar month
 * start and end are inclusive Central dates (YYYY-MM-DD), the shape the period queries take. previous() is the period
 * just before, of the same cadence, for comparing periods. Date math is on UTC midnights of the calendar dates, so a
 * daylight-saving change never moves a boundary.
 */
export type Cadence = 'daily' | 'weekly' | 'monthly';
export interface Period { cadence: Cadence; key: string; start: string; end: string; label: string }

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${Number(d.slice(8, 10))}`;

/** The period of a cadence that contains a Central date. */
export function periodOf(cadence: Cadence, dayCentral: string): Period {
  if (cadence === 'daily') return { cadence, key: `D${dayCentral}`, start: dayCentral, end: dayCentral, label: short(dayCentral) };
  if (cadence === 'weekly') {
    const t = ms(dayCentral);
    const monday = t - (((new Date(t).getUTCDay() + 6) % 7) * DAY);
    const start = iso(monday); const end = iso(monday + 6 * DAY);
    return { cadence, key: `W${start}`, start, end, label: `Week of ${short(start)}` };
  }
  const start = `${dayCentral.slice(0, 7)}-01`;
  const y = Number(start.slice(0, 4)); const m = Number(start.slice(5, 7));
  const end = iso(Date.UTC(y, m, 1) - DAY);
  return { cadence, key: `M${start.slice(0, 7)}`, start, end, label: `${MONTHS[m - 1]} ${y}` };
}

export function previous(p: Period): Period {
  return periodOf(p.cadence, iso(ms(p.start) - DAY));
}

/** A key back to its period; null for anything malformed. */
export function periodFromKey(key: string): Period | null {
  const d = /^D(\d{4}-\d{2}-\d{2})$/.exec(key); const w = /^W(\d{4}-\d{2}-\d{2})$/.exec(key); const m = /^M(\d{4}-\d{2})$/.exec(key);
  const real = (s: string) => !Number.isNaN(ms(s)) && iso(ms(s)) === s;
  if (d && real(d[1])) return periodOf('daily', d[1]);
  if (w && real(w[1]) && new Date(ms(w[1])).getUTCDay() === 1) return periodOf('weekly', w[1]);
  if (m && real(`${m[1]}-01`)) return periodOf('monthly', `${m[1]}-01`);
  return null;
}
