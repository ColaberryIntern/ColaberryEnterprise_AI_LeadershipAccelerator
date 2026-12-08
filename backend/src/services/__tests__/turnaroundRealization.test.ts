/**
 * The realization rate, and everything derived from it, must move together.
 *
 * WHY THIS TEST EXISTS. On 2026-12-08 the measured realization rate moved from 46.3% to
 * 39.0%, because `ReverseNSF` - a bank draft reversed for insufficient funds - matched no
 * status set our code knew and so never entered the attempted-dollar denominator. The
 * rate itself is one number in one object, but it is not used as a parameter inside
 * `turnaroundData.js`: every `realistic` figure in the ISA run-off curve and every
 * `realized` figure in the live-book decay curve is a HARDCODED nominal x rate. Change
 * the rate alone and the file silently contradicts itself while `assertRealizationIsApplied`
 * still passes, because that check only asserts realistic < nominal, which stays true at
 * any rate below 1.
 *
 * So these tests pin the rate AND the arithmetic that depends on it. If someone
 * re-measures realization again, this suite fails until the derived figures are
 * recomputed too, which is exactly the failure that should happen.
 *
 * WHY IT LIVES HERE. `backend/jest.config.ts` sets `roots: ['<rootDir>/src']`, so a test
 * file under `scripts/` is never collected. The subject is reached by relative path
 * instead. That is deliberate: a test nobody runs is worse than no test, because the
 * green tick reports on an empty set.
 */

/* eslint-disable @typescript-eslint/no-var-requires */
const TURNAROUND = require('../../../../scripts/artifacts/tickets/turnaroundData.js');

interface RealizationBlock {
  rate: number;
  settled: number;
  attempted: number;
  implication: string;
  supersedes: { rate: number; settled: number; attempted: number; why: string; src: string };
  src: string;
}

interface Curve {
  nominalRemaining: number;
  realisticRemaining: number;
  curve: Array<{ month: string; nominal: number; realistic: number }>;
}

interface LiveBook {
  nominalMonthly: number;
  realizedMonthly: number;
  decay: Array<{ month: string; realized: number; schedules: number }>;
}

const REALIZATION: RealizationBlock = TURNAROUND.REALIZATION;
const ISA_RUNOFF: Curve = TURNAROUND.ISA_RUNOFF;
const LIVE_BOOK: LiveBook = TURNAROUND.LIVE_BOOK;

describe('the measured realization rate', () => {
  it('is 39.0%, the rate measured at the processor on 2026-12-08', () => {
    expect(REALIZATION.rate).toBe(0.390);
  });

  it('is not the old 46.3%, which flattered itself by dropping ReverseNSF', () => {
    expect(REALIZATION.rate).not.toBe(0.463);
  });

  it('reproduces itself from its own settled and attempted dollars', () => {
    const derived = REALIZATION.settled / REALIZATION.attempted;
    expect(derived).toBeCloseTo(REALIZATION.rate, 3);
    expect(REALIZATION.settled).toBe(145090);
    expect(REALIZATION.attempted).toBe(372131);
  });

  it('says what it replaced and why, so the move is auditable', () => {
    expect(REALIZATION.supersedes.rate).toBe(0.463);
    expect(REALIZATION.supersedes.settled / REALIZATION.supersedes.attempted).toBeCloseTo(0.463, 3);
    expect(REALIZATION.supersedes.why).toMatch(/ReverseNSF/);
    expect(REALIZATION.supersedes.src).toBeTruthy();
  });

  it('carries a source naming the window it was measured over', () => {
    expect(REALIZATION.src).toMatch(/2026-11-30/);
    expect(REALIZATION.src).toMatch(/2026-12-08/);
  });

  it('states the overstatement multiple that matches its own rate', () => {
    const multiple = (1 / REALIZATION.rate).toFixed(1);
    expect(multiple).toBe('2.6');
    expect(REALIZATION.implication).toMatch(/2\.6 times/);
  });
});

describe('every figure derived from the rate moved with it', () => {
  it('prices each ISA run-off month at nominal times the rate', () => {
    for (const row of ISA_RUNOFF.curve) {
      expect(row.realistic).toBe(Math.round(row.nominal * REALIZATION.rate));
    }
  });

  it('keeps the remaining total equal to the sum of its own curve', () => {
    const summed = ISA_RUNOFF.curve.reduce((acc, r) => acc + r.realistic, 0);
    expect(ISA_RUNOFF.realisticRemaining).toBe(summed);
  });

  it('keeps the remaining total equal to nominal times the rate', () => {
    expect(ISA_RUNOFF.realisticRemaining).toBe(
      Math.round(ISA_RUNOFF.nominalRemaining * REALIZATION.rate),
    );
  });

  it('prices the live book at nominal times the rate', () => {
    expect(LIVE_BOOK.realizedMonthly).toBe(
      Math.round(LIVE_BOOK.nominalMonthly * REALIZATION.rate),
    );
  });

  it('starts the decay curve at the same realized figure as the book itself', () => {
    expect(LIVE_BOOK.decay[0].realized).toBe(LIVE_BOOK.realizedMonthly);
  });

  it('never lets the decay curve rise, because schedules only end', () => {
    for (let i = 1; i < LIVE_BOOK.decay.length; i += 1) {
      expect(LIVE_BOOK.decay[i].realized).toBeLessThanOrEqual(LIVE_BOOK.decay[i - 1].realized);
      expect(LIVE_BOOK.decay[i].schedules).toBeLessThanOrEqual(LIVE_BOOK.decay[i - 1].schedules);
    }
  });
});

describe('the self-checks the data file ships with still pass', () => {
  it('returns the live rate from assertRealizationIsApplied', () => {
    expect(TURNAROUND.assertRealizationIsApplied()).toBe(0.390);
  });

  it('still finds a source on every figure', () => {
    expect(() => TURNAROUND.assertEveryFigureHasASource()).not.toThrow();
  });
});
