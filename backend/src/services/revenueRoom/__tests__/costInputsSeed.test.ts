import { SEED_REVENUE, SEED_LINES } from '../costInputsSeed';

/**
 * These are change-detectors, not arithmetic.
 *
 * The `legacy_da` line read $13,877 from the day it was written until 2026-12-07, when the
 * book was measured at the processor and turned out to be $11,507 - 18% lower, on a line
 * that is the largest single number in a funding conversation. Nothing failed when it went
 * stale, and nothing failed when it was corrected, which is the whole problem.
 *
 * So the measured figures are pinned here. A future change to one has to break this test
 * first, which makes it a decision with a new measurement behind it rather than a
 * drive-by edit.
 */
describe('SEED_REVENUE measured figures are pinned', () => {
  function line(key: string) {
    const found = SEED_REVENUE.find((r) => r.key === key);
    if (!found) throw new Error(`SEED_REVENUE has no "${key}" line`);
    return found;
  }

  it('holds the legacy DA book at the figure measured on 2026-12-07', () => {
    // $11,507/mo: the three complete months to 30 November 2026, scoped by origin to
    // schedules our app did not create. Reproduce with:
    //   paysimpleScheduleAudit.ts --scope legacy --months 12
    // The book is declining about 1% a month, so a longer average reads high: the
    // 12-month average was $12,211 and November alone was $10,592.
    expect(line('legacy_da').monthly).toBe(11507);
  });

  it('keeps the measurement date in the legacy DA note', () => {
    // Without the date nobody can tell whether the number is this quarter's or last
    // year's, which is exactly how it sat 18% high for months.
    expect(line('legacy_da').note).toContain('2026-12-07');
  });

  it('records that suspending the dead schedules does not move this line', () => {
    // 42 schedules were suspended on 2026-12-07. They collected nothing, so revenue is
    // unchanged - and someone reconciling afterwards needs to know that was expected
    // rather than go looking for $10,500 that was never arriving.
    expect(line('legacy_da').note).toMatch(/changes this line by nothing/i);
  });

  it('still shows the lines that have never earned as zero', () => {
    // Enterprise, government and Live have each shipped and earned nothing. A hopeful
    // number here would be the easiest and most damaging edit in the file.
    expect(line('enterprise').monthly).toBe(0);
    expect(line('gov').monthly).toBe(0);
    expect(line('live').monthly).toBe(0);
  });
});

/**
 * `SEED_PEOPLE` is deliberately not asserted anywhere in this file. It holds individual
 * compensation and this repository is public, so no test here reads or restates a pay
 * figure.
 */
describe('the seed is structurally sound', () => {
  it('gives every revenue line a note, so no figure is unsourced', () => {
    for (const r of SEED_REVENUE) {
      expect(typeof r.note).toBe('string');
      expect(r.note.trim().length).toBeGreaterThan(0);
    }
  });

  it('uses no key twice in revenue or cost lines', () => {
    // A duplicate key silently wins or loses depending on iteration order, and both
    // answers are wrong.
    const revKeys = SEED_REVENUE.map((r) => r.key);
    expect(new Set(revKeys).size).toBe(revKeys.length);
    const costKeys = SEED_LINES.map((c) => c.key);
    expect(new Set(costKeys).size).toBe(costKeys.length);
  });

  it('never carries a negative monthly figure', () => {
    for (const r of SEED_REVENUE) expect(r.monthly).toBeGreaterThanOrEqual(0);
    for (const c of SEED_LINES) expect(c.monthly).toBeGreaterThanOrEqual(0);
  });

  it('labels every line with something a reader can recognize', () => {
    for (const r of SEED_REVENUE) expect(r.label.trim().length).toBeGreaterThan(0);
    for (const c of SEED_LINES) expect(c.label.trim().length).toBeGreaterThan(0);
  });
});
