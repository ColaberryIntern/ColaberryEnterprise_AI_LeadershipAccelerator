import { z } from 'zod';

/**
 * The Synapse Connect return model (SC3.3): the only source of figures on the card (kit docs/06_EXPERIENCE_SPEC.md,
 * "Return model"). Pure functions, no I/O. A twin lives at frontend/src/pages/ali/returnModel.ts so the sliders recount
 * without a round trip; both run the one case table at frontend/src/pages/ali/returnCases.json, so they cannot drift
 * without a test failing.
 *
 *   hours_all = per_week x minutes_each / 60 x 52      current  = hours_all x hourly_rate
 *   recovered = current x recovery                     remaining = current - recovered
 *   hours     = hours_all x recovery                   workdays = hours / 8      per_week = hours / 52
 *
 * The figure is staff capacity, never revenue or cash savings. Recovery is a fraction (0.6 = 60 percent), as the
 * library stores it; the screen shows it as a percent.
 *
 * Failure modes: non-finite or negative inputs throw RangeError (a bug upstream, never a figure). Inputs from a
 * visitor are checked against RETURN_INPUTS (the slider ranges) at the route before they reach this module.
 */

/** Slider ranges from the kit: volume 1 to 400, minutes 2 to 240, rate 15 to 150, recovery 20 to 80 percent in 5s. */
export const RETURN_LIMITS = {
  perWeek: { min: 1, max: 400, step: 1 },
  minutesEach: { min: 2, max: 240, step: 1 },
  hourlyRate: { min: 15, max: 150, step: 1 },
  recoveryPercent: { min: 20, max: 80, step: 5 },
} as const;

/** The card range: low and high multiples of the default annual figure, rounded to the nearest thousand. */
/** Whole percents, so the cents arithmetic in cardRange stays exact (0.65 x 100 is 65.00000000000001 in floating point). */
export const RANGE_LOW_PERCENT = 65;
export const RANGE_HIGH_PERCENT = 125;

export interface ReturnInputs {
  perWeek: number;
  minutesEach: number;
  hourlyRate: number;
  /** A fraction: 0.6 means 60 percent of each task's time comes back. */
  recovery: number;
}

export interface ReturnFigures {
  hoursAll: number;
  current: number;
  recovered: number;
  remaining: number;
  hours: number;
  workdays: number;
  perWeek: number;
}

export interface CardRange {
  low: number;
  high: number;
}

const int = (min: number, max: number) => z.number().int().min(min).max(max);

/** Visitor-supplied inputs (the sliders). Recovery must be a whole multiple of 5 percent. */
export const RETURN_INPUTS = z.object({
  perWeek: int(RETURN_LIMITS.perWeek.min, RETURN_LIMITS.perWeek.max),
  minutesEach: int(RETURN_LIMITS.minutesEach.min, RETURN_LIMITS.minutesEach.max),
  hourlyRate: int(RETURN_LIMITS.hourlyRate.min, RETURN_LIMITS.hourlyRate.max),
  recovery: z.number().refine((r) => {
    const pct = Math.round(r * 100);
    return Math.abs(r * 100 - pct) < 1e-9 && pct % RETURN_LIMITS.recoveryPercent.step === 0
      && pct >= RETURN_LIMITS.recoveryPercent.min && pct <= RETURN_LIMITS.recoveryPercent.max;
  }, 'recovery must be 0.20 to 0.80 in steps of 0.05'),
}).strict();

function assertUsable(inputs: ReturnInputs): void {
  for (const [name, value] of Object.entries(inputs)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`returnModel: ${name} must be a finite number at or above 0`);
    }
  }
}

export function computeReturn(inputs: ReturnInputs): ReturnFigures {
  assertUsable(inputs);
  const hoursAll = (inputs.perWeek * inputs.minutesEach / 60) * 52;
  const current = hoursAll * inputs.hourlyRate;
  const recovered = current * inputs.recovery;
  const hours = hoursAll * inputs.recovery;
  return { hoursAll, current, recovered, remaining: current - recovered, hours, workdays: hours / 8, perWeek: hours / 52 };
}

/**
 * Rounding nudge, in thousands of dollars. Floating point lands an exact half thousand a hair low (5,200 x 1.25 comes
 * out as 6,499.999999 and would round to 6,000, not 7,000). On the slider grid (whole inputs, recovery in 5 percent
 * steps) no exact value sits closer than about 1.7e-9 thousand below a half, and float error is near 1e-11, so a
 * 1e-9 nudge fixes every half without moving anything else. An exhaustive check of all 338,041,600 grid ends against
 * exact integer arithmetic found 0 differences (SC3.3 session log); rounding to cents first is NOT safe (24 misses).
 */
export const ROUNDING_NUDGE = 1e-9;

/** Low and high ends for an opportunity card, each to the nearest thousand dollars, halves up. */
export function cardRange(annual: number): CardRange {
  if (!Number.isFinite(annual) || annual < 0) throw new RangeError('returnModel: annual must be a finite number at or above 0');
  const toThousand = (percent: number): number => Math.round((annual * percent) / 100000 + ROUNDING_NUDGE) * 1000;
  return { low: toThousand(RANGE_LOW_PERCENT), high: toThousand(RANGE_HIGH_PERCENT) };
}
