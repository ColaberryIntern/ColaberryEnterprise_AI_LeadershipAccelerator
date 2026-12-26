/**
 * Frontend twin of backend/src/services/synapseConnect/returnModel.ts (SC3.3), so the sliders recount on the phone
 * without a round trip. Same formulas, same rounding; both sides run the shared case table in ./returnCases.json, so a
 * change to one that is not made to the other fails a test. Staff capacity only, never revenue.
 */

export const RETURN_LIMITS = {
  perWeek: { min: 1, max: 400, step: 1 },
  minutesEach: { min: 2, max: 240, step: 1 },
  hourlyRate: { min: 15, max: 150, step: 1 },
  recoveryPercent: { min: 20, max: 80, step: 5 },
} as const;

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

/** Rounding nudge in thousands; see the backend twin for why 1e-9 is exact on the slider grid. */
export const ROUNDING_NUDGE = 1e-9;

/** Low and high card ends, to the nearest thousand, halves up (see the backend twin). */
export function cardRange(annual: number): CardRange {
  if (!Number.isFinite(annual) || annual < 0) throw new RangeError('returnModel: annual must be a finite number at or above 0');
  const toThousand = (percent: number): number => Math.round((annual * percent) / 100000 + ROUNDING_NUDGE) * 1000;
  return { low: toThousand(RANGE_LOW_PERCENT), high: toThousand(RANGE_HIGH_PERCENT) };
}
