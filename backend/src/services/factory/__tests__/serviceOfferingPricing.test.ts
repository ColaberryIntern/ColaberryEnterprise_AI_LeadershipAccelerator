/**
 * MK1.1 (CC-20261206-ab28): the service catalog's pricing/delivery fields. Pure module, no ORM.
 * Every price here is an obviously fake test value; the repo is public and real prices live only in the database.
 */
import {
  mergePricing, pricingFromRow, touchesPricing, toMoney, ServicePricingError, MAX_AMOUNT_USD, MAX_WEEKS,
} from '../serviceOfferingPricing';

describe('pricingFromRow', () => {
  it('reads NUMERIC strings from pg as numbers and returns all five keys', () => {
    expect(pricingFromRow({ price_min: '111.00', price_max: '222.50', price_unit: 'month', typical_weeks: 4, demo_url: 'https://example.test' }))
      .toEqual({ priceMin: 111, priceMax: 222.5, priceUnit: 'month', typicalWeeks: 4, demoUrl: 'https://example.test' });
  });

  it('returns null for every unset field (not priced yet)', () => {
    expect(pricingFromRow({})).toEqual({ priceMin: null, priceMax: null, priceUnit: null, typicalWeeks: null, demoUrl: null });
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
  it('happy path: writes all five columns', () => {
    expect(mergePricing({}, { priceMin: 100, priceMax: 200, priceUnit: 'project', typicalWeeks: 6, demoUrl: ' https://example.test/d ' }))
      .toEqual({ price_min: 100, price_max: 200, price_unit: 'project', typical_weeks: 6, demo_url: 'https://example.test/d' });
  });

  it('rejects min > max', () => {
    expect(() => mergePricing({}, { priceMin: 300, priceMax: 200 })).toThrow(ServicePricingError);
  });

  it('checks the MERGED values: a patch with only a min above the stored max is rejected', () => {
    expect(() => mergePricing({ price_min: '100', price_max: '200' }, { priceMin: 250 })).toThrow(/Minimum price cannot be more/);
  });

  it('keeps stored values the patch does not mention, and null clears one', () => {
    expect(mergePricing({ price_min: '100', price_max: '200', price_unit: 'hour' }, { priceMax: null }))
      .toEqual({ price_min: 100, price_max: null, price_unit: 'hour', typical_weeks: null, demo_url: null });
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
  });
});
