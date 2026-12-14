/**
 * fundingModel: the pure numbers behind "Watch one workflow pay for the next" on /pricing.
 *
 * Illustrative units only, never dollars, never a forecast (Ali, 2026-12-13). Kept out of
 * the component so the two routes can be unit tested:
 *  - 'self': half of each month's value goes into a fund; when the fund reaches the
 *    cost of a build, the next workflow starts the following month.
 *  - 'budget': workflows 2 and 3 start in months 3 and 5, paid from a budget.
 */
export type FundingMode = 'self' | 'budget';

export interface FundingMonth {
  readonly m: number;
  /** Value returned that month by workflows 1, 2 and 3. */
  readonly v: readonly [number, number, number];
  /** What is saved toward the next build at the end of the month ('self' only). */
  readonly fund: number;
}

export interface FundingEvent {
  readonly m: number;
  readonly text: string;
  readonly big?: boolean;
}

export interface FundingRun {
  readonly months: readonly FundingMonth[];
  readonly events: readonly FundingEvent[];
  /** Start month of each workflow, or null if it never starts within the year. */
  readonly start: readonly (number | null)[];
}

export const BUILD_COST = 15;
export const FUND_SHARE = 0.5;
export const MONTHS = 12;

/** Value a workflow returns in its k-th month: ramps up over three months. */
export function ramp(k: number): number {
  if (k <= 0) return 0;
  if (k === 1) return 3;
  if (k === 2) return 6;
  return 10;
}

const NAMES = ['🧾 Workflow 1', '⚙️ Workflow 2', '🎧 Workflow 3'];

export function simulate(mode: FundingMode): FundingRun {
  const start: (number | null)[] = [1, null, null];
  if (mode === 'budget') {
    start[1] = 3;
    start[2] = 5;
  }
  let fund = 0;
  const months: FundingMonth[] = [];
  const events: FundingEvent[] = [{ m: 1, text: '🧪 Pilot starts on 🧾 Workflow 1.' }];
  if (mode === 'self') {
    events.push({ m: 3, text: '📈 Workflow 1 is returning value. Part of it goes in the jar.' });
  } else {
    events.push(
      { m: 3, text: '🚀 Budget approved: ⚙️ Workflow 2 starts.' },
      { m: 5, text: '🚀 🎧 Workflow 3 starts from the same budget.' },
    );
  }
  for (let m = 1; m <= MONTHS; m += 1) {
    // The start month is spent building (0), then value ramps up.
    const v = start.map((s) => (s === null ? 0 : ramp(m - s))) as [
      number,
      number,
      number,
    ];
    if (mode === 'self') {
      fund += (v[0] + v[1] + v[2]) * FUND_SHARE;
      const next = start.findIndex((s) => s === null);
      if (next > 0 && fund >= BUILD_COST && m < MONTHS) {
        fund -= BUILD_COST;
        start[next] = m + 1;
        events.push({
          m,
          text: `💰 The fund covers the next build. ${NAMES[next]} starts next month.`,
          big: true,
        });
      }
    }
    months.push({ m, v, fund: mode === 'self' ? fund : 0 });
  }
  return { months, events: events.sort((a, b) => a.m - b.m), start };
}
