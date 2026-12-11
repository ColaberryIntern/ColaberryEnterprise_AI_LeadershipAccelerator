/**
 * productDemoFlag — the rollout gate for STORY-950, and the rule that the gate is not the
 * source of truth.
 *
 * Written from the same three concerns as `connectedDemoFlag.test.ts`, because the module is
 * written from the same three concerns:
 *
 *   1. the env parse, table-driven, in BOTH directions, including values that LOOK like "on";
 *   2. the board lookup, including what it does when the database is unavailable;
 *   3. the difference between the soft lookup and the strict one, which is the whole reason
 *      there are two functions rather than one with an argument.
 */
const count = jest.fn(async () => 0);
jest.mock('../../../models/StudentTask', () => ({
  __esModule: true,
  default: { count: (...a: unknown[]) => count(...(a as [])) },
}));

import {
  productDemoEnabledFor,
  productDemoMaterializedFor,
  productDemoMaterializedForStrict,
  productDemoForPublish,
  ProductDemoLookupFailed,
} from '../productDemoFlag';
import { PRODUCT_DEMO_STORY_ID } from '../productDemoStory';

const ENR = 'enr-in-scope';
const OTHER = 'enr-not-in-scope';

beforeEach(() => {
  jest.clearAllMocks();
  count.mockResolvedValue(0);
});

describe('productDemoEnabledFor: the env parse', () => {
  /**
   * One table, both directions. A suite that only listed the true cases would pass against a
   * function that returned true for everything, which is precisely the failure mode of a
   * rollout gate nobody can turn off.
   */
  const cases: Array<[string | null | undefined, string | null, boolean, string]> = [
    [undefined, ENR, false, 'unset means off'],
    [null, ENR, false, 'null means off'],
    ['', ENR, false, 'empty means off'],
    ['   ', ENR, false, 'whitespace means off'],
    ['off', ENR, false, 'off means off'],
    ['on', ENR, false, 'a value that LOOKS like on is not "all" and means off'],
    ['true', ENR, false, 'so is true'],
    ['1', ENR, false, 'so is 1'],
    ['all', ENR, true, 'all means everybody'],
    ['all', null, true, 'all does not need an enrollment'],
    [ENR, ENR, true, 'a named enrollment is in scope'],
    [` ${ENR} `, ENR, true, 'and surrounding whitespace does not change that'],
    [`${OTHER},${ENR}`, ENR, true, 'a list contains it'],
    [`${OTHER}, ${ENR}`, ENR, true, 'even spaced out'],
    [OTHER, ENR, false, 'a different enrollment is not in scope'],
    [ENR, null, false, 'a list cannot match a build with no enrollment'],
    [ENR, undefined, false, 'nor an undefined one'],
  ];

  it.each(cases)('%s with %s -> %s (%s)', (setting, enr, expected) => {
    expect(productDemoEnabledFor(enr, setting as string | null)).toBe(expected);
  });
});

describe('productDemoMaterializedFor: the board is the source of truth', () => {
  it('asks for this project\'s STORY-950 row and nothing else', async () => {
    count.mockResolvedValue(1);
    await expect(productDemoMaterializedFor('p1')).resolves.toBe(true);
    expect(count).toHaveBeenCalledWith({
      where: { project_id: 'p1', story_id: PRODUCT_DEMO_STORY_ID },
    });
  });

  it('is false when there is no row', async () => {
    count.mockResolvedValue(0);
    await expect(productDemoMaterializedFor('p1')).resolves.toBe(false);
  });

  it('answers false for no project without touching the database', async () => {
    await expect(productDemoMaterializedFor(null)).resolves.toBe(false);
    await expect(productDemoMaterializedFor(undefined)).resolves.toBe(false);
    expect(count).not.toHaveBeenCalled();
  });

  it('fails soft to false, and says so in the log rather than swallowing it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    count.mockRejectedValue(new Error('connection terminated'));
    await expect(productDemoMaterializedFor('p1')).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
    const line = JSON.parse(warn.mock.calls[0][0] as string);
    expect(line.event).toBe('product_demo_row_lookup_failed');
    expect(line.error_class).toBe('Error');
    expect(line.outcome).toBe('partial');
    warn.mockRestore();
  });
});

describe('the strict lookup, for callers whose answer latches', () => {
  it('throws rather than guessing when the database is unreachable', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    count.mockRejectedValue(new Error('connection terminated'));
    await expect(productDemoMaterializedForStrict('p1')).rejects.toBeInstanceOf(ProductDemoLookupFailed);
    warn.mockRestore();
  });

  it('carries a stable error_class, so "no row" and "could not tell" are distinguishable', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    count.mockRejectedValue(new Error('boom'));
    const err = await productDemoMaterializedForStrict('p1').catch((e) => e);
    expect(err.error_class).toBe('ProductDemoLookupFailed');
    expect(String(err.message)).toContain('p1');
    warn.mockRestore();
  });

  it('still treats no project id as an answer, not a failure', async () => {
    await expect(productDemoMaterializedForStrict(null)).resolves.toBe(false);
    expect(count).not.toHaveBeenCalled();
  });

  it('agrees with the soft lookup whenever the database answers', async () => {
    count.mockResolvedValue(1);
    await expect(productDemoMaterializedForStrict('p1')).resolves.toBe(true);
    count.mockResolvedValue(0);
    await expect(productDemoMaterializedForStrict('p1')).resolves.toBe(false);
  });
});

describe('productDemoForPublish: the row outlives the flag', () => {
  it('renders when the flag is on, without asking the board', async () => {
    await expect(productDemoForPublish('p1', ENR, 'all')).resolves.toBe(true);
    expect(count).not.toHaveBeenCalled();
  });

  it('keeps rendering for a build that already has the row after the flag goes off', async () => {
    // The student has already been asked to build it. Dropping the instructions out of their
    // repository because a variable changed is the failure this half exists to prevent.
    count.mockResolvedValue(1);
    await expect(productDemoForPublish('p1', ENR, 'off')).resolves.toBe(true);
  });

  it('does not render for a build that has neither', async () => {
    count.mockResolvedValue(0);
    await expect(productDemoForPublish('p1', ENR, 'off')).resolves.toBe(false);
  });
});
