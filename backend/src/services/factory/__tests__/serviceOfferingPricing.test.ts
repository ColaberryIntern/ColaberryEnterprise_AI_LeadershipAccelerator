/**
 * MK1.1 (CC-20261206-ab28): the service catalog's pricing/delivery fields. Pure module, no ORM.
 * Every price here is an obviously fake test value; the repo is public and real prices live only in the database.
 */
import {
  mergePricing, pricingFromRow, touchesPricing, toMoney, ServicePricingError, MAX_AMOUNT_USD, MAX_WEEKS,
} from '../serviceOfferingPricing';

describe('pricingFromRow', () => {
  it('reads NUMERIC strings from pg as numbers and returns all six keys', () => {
    expect(pricingFromRow({ price_min: '111.00', price_max: '222.50', price_unit: 'month', typical_weeks: 4, demo_url: 'https://example.test', deposit_usd: '333.00' }))
      .toEqual({ priceMin: 111, priceMax: 222.5, priceUnit: 'month', typicalWeeks: 4, demoUrl: 'https://example.test', deposit: 333 });
  });

  it('returns null for every unset field (not priced yet)', () => {
    expect(pricingFromRow({})).toEqual({ priceMin: null, priceMax: null, priceUnit: null, typicalWeeks: null, demoUrl: null, deposit: null });
  });

  it('drops a stored unit that is not one of the allowed units', () => {
    expect(pricingFromRow({ price_unit: 'decade' }).priceUnit).toBeNull();
  });
});

describe('toMoney', () => {
  it.each([[null, null], [undefined, null], ['', null], ['abc', null], ['0', 0], [0, 0], ['12.5', 12.5]])('%p -> %p', (v, out) => {
    expect(toMoney(v)).toBe(out);
  });
});

describe('mergePricing', () => {
  it('happy path: writes all six columns', () => {
    expect(mergePricing({}, { priceMin: 100, priceMax: 200, priceUnit: 'project', typicalWeeks: 6, demoUrl: ' https://example.test/d ', deposit: 400 }))
      .toEqual({ price_min: 100, price_max: 200, price_unit: 'project', typical_weeks: 6, demo_url: 'https://example.test/d', deposit_usd: 400 });
  });

  it('rejects min > max', () => {
    expect(() => mergePricing({}, { priceMin: 300, priceMax: 200 })).toThrow(ServicePricingError);
  });

  it('checks the MERGED values: a patch with only a min above the stored max is rejected', () => {
    expect(() => mergePricing({ price_min: '100', price_max: '200' }, { priceMin: 250 })).toThrow(/Minimum price cannot be more/);
  });

  it('keeps stored values the patch does not mention, and null clears one', () => {
    expect(mergePricing({ price_min: '100', price_max: '200', price_unit: 'hour' }, { priceMax: null }))
      .toEqual({ price_min: 100, price_max: null, price_unit: 'hour', typical_weeks: null, demo_url: null, deposit_usd: null });
  });

  it('accepts min == max and a price of 0 (boundaries)', () => {
    expect(mergePricing({}, { priceMin: 0, priceMax: 0 })).toMatchObject({ price_min: 0, price_max: 0 });
  });

  it.each([
    ['an unknown unit', { priceUnit: 'decade' as any }],                    // eslint-disable-line @typescript-eslint/no-explicit-any
    ['typical weeks 0', { typicalWeeks: 0 }],
    ['fractional weeks', { typicalWeeks: 2.5 }],
    ['weeks above the cap', { typicalWeeks: MAX_WEEKS + 1 }],
    ['a negative price', { priceMin: -1 }],
    ['a price above the cap', { priceMax: MAX_AMOUNT_USD + 1 }],
    ['a negative deposit', { deposit: -1 }],
    ['a deposit above the cap', { deposit: MAX_AMOUNT_USD + 1 }],
    ['a non-url demo link', { demoUrl: 'not a url' }],
    ['a javascript: demo link', { demoUrl: 'javascript:alert(1)' }],
  ])('rejects %s', (_label, patch) => {
    expect(() => mergePricing({}, patch)).toThrow(ServicePricingError);
  });

  it('is idempotent: merging the same patch twice gives the same columns', () => {
    const patch = { priceMin: 10, priceMax: 20, priceUnit: 'month' as const, typicalWeeks: 2, demoUrl: 'https://example.test' };
    const once = mergePricing({}, patch);
    expect(mergePricing(once, patch)).toEqual(once);
  });

  it('a blank demo link clears it rather than storing an empty string', () => {
    expect(mergePricing({ demo_url: 'https://example.test' }, { demoUrl: '   ' }).demo_url).toBeNull();
  });
});

describe('touchesPricing', () => {
  it('is false for an edit that carries no pricing key, true when any is present (even null)', () => {
    expect(touchesPricing({})).toBe(false);
    expect(touchesPricing({ priceMin: null })).toBe(true);
    expect(touchesPricing({ demoUrl: 'https://example.test' })).toBe(true);
    expect(touchesPricing({ deposit: null })).toBe(true);
  });
});

/**
 * C0.7: the deposit and the per-person unit. Both exist because three of the six offers approved on 2026-12-11
 * could not be stored at all - a build sold as "$7,777 down, then $888 a month" had nowhere to put the deposit,
 * and a cohort sold per head had to be filed as a project price, which under-quotes twenty people by twenty times.
 */
describe('deposit and the per-person unit (C0.7)', () => {
  it('a deposit survives a round trip and is independent of the recurring price', () => {
    const cols = mergePricing({}, { priceMin: 500, priceMax: 500, priceUnit: 'month', deposit: 333 });
    expect(cols).toMatchObject({ price_min: 500, price_unit: 'month', deposit_usd: 333 });
    expect(pricingFromRow(cols as unknown as Record<string, unknown>).deposit).toBe(333);
  });

  it('a deposit alone is allowed: a one-off project has no recurring price to pair with', () => {
    expect(mergePricing({}, { deposit: 333 })).toMatchObject({ price_min: null, price_max: null, deposit_usd: 333 });
  });

  it('a deposit larger than the recurring price is allowed, because that is the normal shape', () => {
    expect(() => mergePricing({}, { priceMin: 100, priceMax: 100, deposit: 9000 })).not.toThrow();
  });

  it('clearing the deposit stores null rather than leaving the old amount behind', () => {
    expect(mergePricing({ deposit_usd: '333' }, { deposit: null }).deposit_usd).toBeNull();
  });

  it('a patch that does not mention the deposit keeps it', () => {
    expect(mergePricing({ deposit_usd: '333' }, { priceMin: 50 }).deposit_usd).toBe(333);
  });

  it('accepts the per-person unit and still rejects one that is not on the list', () => {
    expect(mergePricing({}, { priceUnit: 'person' }).price_unit).toBe('person');
    expect(() => mergePricing({}, { priceUnit: 'head' as never })).toThrow(ServicePricingError);
  });

  it('reads a stored per-person unit back rather than dropping it as unknown', () => {
    expect(pricingFromRow({ price_unit: 'person' }).priceUnit).toBe('person');
  });

  it('is idempotent with a deposit present', () => {
    const patch = { priceMin: 10, priceMax: 20, priceUnit: 'person' as const, deposit: 99 };
    const once = mergePricing({}, patch);
    expect(mergePricing(once, patch)).toEqual(once);
  });
});
