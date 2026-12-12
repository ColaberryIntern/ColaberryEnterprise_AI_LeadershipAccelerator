import {
  mergeOfferPricing, offerPricingFromRow, touchesOfferPricing, OFFER_PRICING_KEYS,
  MAX_TERM_MONTHS, MAX_HOURS_MONTHLY, MAX_LADDER_RANK, MAX_AMOUNT_USD, PRICE_UNITS, ServicePricingError,
} from '../commercialOfferPricing';
import { PRICE_UNITS as CAPABILITY_PRICE_UNITS, MAX_AMOUNT_USD as CAPABILITY_MAX_AMOUNT } from '../../factory/serviceOfferingPricing';

/**
 * The commercial fields of an offer.
 *
 * NO REAL PRICE APPEARS IN THIS FILE. The repo is public; the figures below are obviously-fake stand-ins
 * (7777, 888, 111) chosen so a reader cannot mistake one for a decision. What is being tested is the rules,
 * and a rule does not need a real number to be tested.
 *
 * Two things here are worth more than the rest:
 *
 *   - THE MERGE IS VALIDATED, NOT THE PATCH. A PATCH that sends only `priceUnit: null` must be rejected when
 *     the STORED row has a recurring price, because the result would be an amount nobody can quote. Checking
 *     the patch alone would let an edit leave a row in a state no create would have accepted.
 *   - THE CONSTANTS ARE SHARED, NOT COPIED. An earlier draft of this work declared its own unit list and had
 *     already lost `hour` from it. A test that asserts the identity of the two lists is the only thing that
 *     stops that happening again quietly.
 */
describe('commercialOfferPricing — shares its vocabulary with the capability catalog', () => {
  it('uses the SAME price units, not a copy', () => {
    expect(PRICE_UNITS).toBe(CAPABILITY_PRICE_UNITS);
    expect([...PRICE_UNITS]).toEqual(['project', 'month', 'hour', 'person']);
  });

  it('uses the same absurd-amount ceiling', () => {
    expect(MAX_AMOUNT_USD).toBe(CAPABILITY_MAX_AMOUNT);
  });
});

describe('offerPricingFromRow', () => {
  it('normalizes the NUMERIC strings pg returns into numbers', () => {
    const out = offerPricingFromRow({
      price_monthly: '888.00', price_once: '7777.50', deposit_usd: '111.00',
      price_unit: 'month', term_months: 6, delivery_hours_monthly: '12.50', ladder_rank: 2,
    });
    expect(out).toEqual({
      priceMonthly: 888, priceOnce: 7777.5, deposit: 111,
      priceUnit: 'month', termMonths: 6, deliveryHoursMonthly: 12.5, ladderRank: 2,
    });
  });

  it('returns every key as null on an empty row, so "unset" is never undefined', () => {
    expect(offerPricingFromRow({})).toEqual({
      priceMonthly: null, priceOnce: null, deposit: null,
      priceUnit: null, termMonths: null, deliveryHoursMonthly: null, ladderRank: null,
    });
  });

  it('drops a unit that is not in the vocabulary rather than passing it through', () => {
    expect(offerPricingFromRow({ price_unit: 'fortnight' }).priceUnit).toBeNull();
  });

  it('keeps a stored ZERO as zero, because 0 is a price and null is the absence of one', () => {
    expect(offerPricingFromRow({ price_monthly: '0.00' }).priceMonthly).toBe(0);
    expect(offerPricingFromRow({ price_monthly: null }).priceMonthly).toBeNull();
  });
});

describe('mergeOfferPricing — undefined keeps, null clears', () => {
  const stored = { price_monthly: '888.00', price_unit: 'month', deposit_usd: '7777.00' };

  it('leaves a field the patch does not mention', () => {
    const out = mergeOfferPricing(stored, { deposit: null });
    expect(out.price_monthly).toBe(888);
    expect(out.price_unit).toBe('month');
    expect(out.deposit_usd).toBeNull();
  });

  it('clears a field the patch sends as null', () => {
    expect(mergeOfferPricing(stored, { priceMonthly: null, priceUnit: null }).price_monthly).toBeNull();
  });

  it('returns the snake_case columns the row expects', () => {
    expect(Object.keys(mergeOfferPricing({}, {})).sort()).toEqual([
      'delivery_hours_monthly', 'deposit_usd', 'ladder_rank', 'price_monthly', 'price_once', 'price_unit', 'term_months',
    ]);
  });
});

describe('mergeOfferPricing — the rules', () => {
  it('rejects a recurring price with no unit, because an amount alone cannot be quoted', () => {
    expect(() => mergeOfferPricing({}, { priceMonthly: 888 })).toThrow(ServicePricingError);
    expect(() => mergeOfferPricing({}, { priceMonthly: 888 })).toThrow(/needs a unit/i);
  });

  it('catches that rule ACROSS A PATCH: clearing the unit on a row that has a price', () => {
    // The failure this is really about. The patch on its own looks harmless.
    expect(() => mergeOfferPricing({ price_monthly: '888.00', price_unit: 'month' }, { priceUnit: null }))
      .toThrow(/needs a unit/i);
  });

  it('allows a unit with no amount, which is just a half-filled draft', () => {
    expect(mergeOfferPricing({}, { priceUnit: 'month' }).price_unit).toBe('month');
  });

  it('allows a deposit with no recurring price, which is a real one-off project', () => {
    expect(mergeOfferPricing({}, { deposit: 7777 }).deposit_usd).toBe(7777);
  });

  it('allows an offer with no price at all, which is what every row means on day one', () => {
    expect(mergeOfferPricing({}, {})).toEqual({
      price_monthly: null, price_once: null, deposit_usd: null,
      price_unit: null, term_months: null, delivery_hours_monthly: null, ladder_rank: null,
    });
  });

  it.each([
    ['priceMonthly', -1],
    ['priceOnce', -1],
    ['deposit', -1],
    ['deliveryHoursMonthly', -1],
  ] as const)('rejects a negative %s', (key, v) => {
    expect(() => mergeOfferPricing({ price_unit: 'month' }, { [key]: v } as any)).toThrow(ServicePricingError);
  });

  it('rejects an amount past the absurd ceiling', () => {
    expect(() => mergeOfferPricing({ price_unit: 'month' }, { priceMonthly: MAX_AMOUNT_USD + 1 })).toThrow(ServicePricingError);
  });

  it('rejects a unit outside the vocabulary', () => {
    expect(() => mergeOfferPricing({}, { priceUnit: 'fortnight' as any })).toThrow(/Price unit must be one of/);
  });

  it('rejects an hour budget past the ceiling, and accepts the ceiling itself', () => {
    expect(() => mergeOfferPricing({}, { deliveryHoursMonthly: MAX_HOURS_MONTHLY + 1 })).toThrow(/Delivery hours/);
    expect(mergeOfferPricing({}, { deliveryHoursMonthly: MAX_HOURS_MONTHLY }).delivery_hours_monthly).toBe(MAX_HOURS_MONTHLY);
  });

  it.each([0, 0.5, -1, MAX_TERM_MONTHS + 1])('rejects a term of %p', (v) => {
    expect(() => mergeOfferPricing({}, { termMonths: v })).toThrow(/Term in months/);
  });

  it('accepts a whole-month term inside the range', () => {
    expect(mergeOfferPricing({}, { termMonths: 6 }).term_months).toBe(6);
  });

  it.each([0, 1.5, MAX_LADDER_RANK + 1])('rejects a ladder position of %p', (v) => {
    expect(() => mergeOfferPricing({}, { ladderRank: v })).toThrow(/Ladder position/);
  });

  it('accepts a zero recurring price when a unit is set, because free is a decision', () => {
    expect(mergeOfferPricing({}, { priceMonthly: 0, priceUnit: 'month' }).price_monthly).toBe(0);
  });
});

describe('touchesOfferPricing', () => {
  it('is false for a patch that only renames, so an unrelated edit never re-validates stored pricing', () => {
    expect(touchesOfferPricing({})).toBe(false);
  });

  it.each(OFFER_PRICING_KEYS)('is true when the patch carries %s', (k) => {
    expect(touchesOfferPricing({ [k]: null } as any)).toBe(true);
  });

  it('names every key the merge actually reads, so the two cannot fall out of step', () => {
    // If a field is added to the merge and not to this list, an edit touching only that field skips
    // validation entirely. Derived from the merge's own output rather than retyped.
    const columns = Object.keys(mergeOfferPricing({}, {}));
    expect(OFFER_PRICING_KEYS.length).toBe(columns.length);
  });
});
