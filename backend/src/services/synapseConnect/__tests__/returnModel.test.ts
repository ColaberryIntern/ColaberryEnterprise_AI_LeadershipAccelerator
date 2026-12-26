import fs from 'fs';
import path from 'path';
import {
  cardRange, computeReturn, RETURN_INPUTS, RETURN_LIMITS, RANGE_HIGH_PERCENT, RANGE_LOW_PERCENT,
  type ReturnFigures, type ReturnInputs,
} from '../returnModel';
import { listIndustries, generalLibrary } from '../expressLibrary';
import { defaultAnnual } from '../expressMatcher';

/**
 * SC3.3: the backend return model against the shared case table (the frontend twin runs the same file, see
 * frontend/src/pages/ali/__tests__/returnModel.test.ts). Expected values were computed with exact fractions outside
 * the code under test, so a formula change on either side fails here.
 */
interface Case { name: string; input: ReturnInputs; expected: ReturnFigures; range: { low: number; high: number } }
const TABLE_PATH = path.resolve(__dirname, '../../../../../frontend/src/pages/ali/returnCases.json');
const CASES: Case[] = JSON.parse(fs.readFileSync(TABLE_PATH, 'utf8')).cases;
const FIELDS: (keyof ReturnFigures)[] = ['hoursAll', 'current', 'recovered', 'remaining', 'hours', 'workdays', 'perWeek'];

describe('returnModel (backend)', () => {
  it('reads a non-trivial shared table', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(9);
  });

  it.each(CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const got = computeReturn(c.input);
    for (const f of FIELDS) expect(got[f]).toBeCloseTo(c.expected[f], 5);
    expect(cardRange(got.recovered)).toEqual(c.range);
  });

  it('matches the kit check case exactly: 1,404 hours and $42,120', () => {
    const r = computeReturn({ perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 });
    expect(Math.round(r.hours)).toBe(1404);
    expect(Math.round(r.recovered)).toBe(42120);
    expect(cardRange(r.recovered)).toEqual({ low: 27000, high: 53000 });
  });

  it('keeps current = recovered + remaining and the hour units consistent', () => {
    for (const c of CASES) {
      const r = computeReturn(c.input);
      expect(r.recovered + r.remaining).toBeCloseTo(r.current, 6);
      expect(r.workdays * 8).toBeCloseTo(r.hours, 9);
      expect(r.perWeek * 52).toBeCloseTo(r.hours, 9);
    }
  });

  it('is idempotent: the same inputs give the same figures', () => {
    const input = CASES[0].input;
    expect(computeReturn(input)).toEqual(computeReturn({ ...input }));
  });

  it('matches exact integer arithmetic on a slice of the slider grid (halves up, no float drift)', () => {
    // Exact: recovered x 6000 = perWeek x minutes x 52 x rate x pct; the range end in thousands = that x percent / 6e8.
    let checked = 0;
    for (let perWeek = 1; perWeek <= 400; perWeek++) {
      for (const minutesEach of [80, 160, 167]) {
        for (const hourlyRate of [41, 82, 125]) {
          for (let pct = 20; pct <= 80; pct += 5) {
            const scaled = BigInt(perWeek * minutesEach * 52 * hourlyRate * pct);
            const exact = (percent: number): number => {
              const n = scaled * BigInt(percent);
              const d = 600000000n;
              return Number((2n * n + d) / (2n * d)) * 1000;
            };
            const r = computeReturn({ perWeek, minutesEach, hourlyRate, recovery: pct / 100 });
            expect(cardRange(r.recovered)).toEqual({ low: exact(65), high: exact(125) });
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(400 * 3 * 3 * 13);
  });

  it('rounds exact half thousands up', () => {
    expect(cardRange(130000)).toEqual({ low: 85000, high: 163000 });
    expect(cardRange(5200)).toEqual({ low: 3000, high: 7000 });
    expect(cardRange(0)).toEqual({ low: 0, high: 0 });
    expect(RANGE_LOW_PERCENT).toBe(65);
    expect(RANGE_HIGH_PERCENT).toBe(125);
  });

  it.each([NaN, Infinity, -1])('refuses a non-usable input (%p)', (bad) => {
    expect(() => computeReturn({ perWeek: bad, minutesEach: 45, hourlyRate: 30, recovery: 0.6 })).toThrow(RangeError);
    expect(() => cardRange(bad)).toThrow(RangeError);
  });

  it('defaultAnnual (ranking) is the model\'s recovered figure for every library opportunity', () => {
    const all = [...listIndustries(), generalLibrary()].flatMap((i) => i.opportunities);
    expect(all.length).toBeGreaterThan(0);
    for (const o of all) {
      const r = computeReturn({ perWeek: o.perWeek, minutesEach: o.minutesEach, hourlyRate: 30, recovery: o.recovery });
      expect(defaultAnnual(o)).toBe(r.recovered);
    }
  });
});

describe('RETURN_INPUTS (slider ranges)', () => {
  const ok = { perWeek: 60, minutesEach: 45, hourlyRate: 30, recovery: 0.6 };

  it('accepts every range end and the check case', () => {
    const { perWeek, minutesEach, hourlyRate, recoveryPercent } = RETURN_LIMITS;
    expect(RETURN_INPUTS.safeParse(ok).success).toBe(true);
    expect(RETURN_INPUTS.safeParse({ perWeek: perWeek.min, minutesEach: minutesEach.min, hourlyRate: hourlyRate.min, recovery: recoveryPercent.min / 100 }).success).toBe(true);
    expect(RETURN_INPUTS.safeParse({ perWeek: perWeek.max, minutesEach: minutesEach.max, hourlyRate: hourlyRate.max, recovery: recoveryPercent.max / 100 }).success).toBe(true);
  });

  it.each([
    ['volume below 1', { perWeek: 0 }], ['volume above 400', { perWeek: 401 }],
    ['minutes below 2', { minutesEach: 1 }], ['minutes above 240', { minutesEach: 241 }],
    ['rate below 15', { hourlyRate: 14 }], ['rate above 150', { hourlyRate: 151 }],
    ['recovery below 20 percent', { recovery: 0.15 }], ['recovery above 80 percent', { recovery: 0.85 }],
    ['recovery off the 5 percent step', { recovery: 0.62 }], ['a fractional volume', { perWeek: 10.5 }],
    ['a string', { perWeek: '60' }], ['an extra field', { revenue: 1 }],
  ])('rejects %s', (_name, patch) => {
    expect(RETURN_INPUTS.safeParse({ ...ok, ...patch }).success).toBe(false);
  });

  it('accepts every 5 percent step from 20 to 80 despite floating point (0.35, 0.55, 0.7)', () => {
    for (let pct = 20; pct <= 80; pct += 5) expect(RETURN_INPUTS.safeParse({ ...ok, recovery: pct / 100 }).success).toBe(true);
  });
});
