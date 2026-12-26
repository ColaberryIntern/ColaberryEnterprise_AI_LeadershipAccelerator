import { cardRange, computeReturn, RANGE_HIGH_PERCENT, RANGE_LOW_PERCENT, RETURN_LIMITS, type ReturnFigures, type ReturnInputs } from '../returnModel';
import table from '../returnCases.json';

/**
 * SC3.3: the frontend twin against the shared case table the backend test also runs
 * (backend/src/services/synapseConnect/__tests__/returnModel.test.ts).
 */
interface Case { name: string; input: ReturnInputs; expected: ReturnFigures; range: { low: number; high: number } }
const CASES: Case[] = (table as { cases: Case[] }).cases;
const FIELDS: (keyof ReturnFigures)[] = ['hoursAll', 'current', 'recovered', 'remaining', 'hours', 'workdays', 'perWeek'];

describe('returnModel (frontend twin)', () => {
  it('reads a non-trivial shared table', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(9);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const got = computeReturn(c.input);
    for (const f of FIELDS) expect(got[f]).toBeCloseTo(c.expected[f], 5);
    expect(cardRange(got.recovered)).toEqual(c.range);
  });

  it('matches the kit check case: 1,404 hours and $42,120', () => {
    const r = computeReturn({ perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 });
    expect(Math.round(r.hours)).toBe(1404);
    expect(Math.round(r.recovered)).toBe(42120);
  });

  it('rounds exact half thousands up and refuses unusable inputs', () => {
    expect(cardRange(130000)).toEqual({ low: 85000, high: 163000 });
    expect(RANGE_LOW_PERCENT).toBe(65);
    expect(RANGE_HIGH_PERCENT).toBe(125);
    expect(() => computeReturn({ perWeek: NaN, minutesEach: 45, hourlyRate: 30, recovery: 0.6 })).toThrow(RangeError);
    expect(() => cardRange(-1)).toThrow(RangeError);
  });

  it('carries the kit slider ranges', () => {
    expect(RETURN_LIMITS).toEqual({
      perWeek: { min: 1, max: 400, step: 1 },
      minutesEach: { min: 2, max: 240, step: 1 },
      hourlyRate: { min: 15, max: 150, step: 1 },
      recoveryPercent: { min: 20, max: 80, step: 5 },
    });
  });
});
