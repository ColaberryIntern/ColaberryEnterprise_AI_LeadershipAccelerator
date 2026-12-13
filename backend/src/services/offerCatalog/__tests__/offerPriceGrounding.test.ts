/**
 * offerPriceGrounding — the pure half of C0.7 phase 3: what a proposal is allowed to state, and how it is said.
 * Every figure here is obviously fake (7777, 333, 9999). The repo is public and no real price may appear in it.
 */
import { groundedOfferFromRow, offerPriceLine, offerPrices, type GroundedOffer } from '../offerPriceGrounding';

const offer = (over: Partial<GroundedOffer> = {}): GroundedOffer => ({
  id: 'o1', slug: 'fake-plan', name: 'Fake Plan', kind: 'plan',
  priceMonthly: null, priceOnce: null, deposit: null, priceUnit: null, termMonths: null,
  ...over,
});

describe('groundedOfferFromRow', () => {
  /**
   * The reason this goes through offerPricingFromRow rather than reading the row directly: pg returns NUMERIC as
   * a string, and "7777.00" would never match the number 7777 in the allow-set. The draft would then be flagged
   * for quoting the price we gave it.
   */
  it('turns the NUMERIC strings pg returns into numbers', () => {
    const o = groundedOfferFromRow({
      id: 'o9', slug: 'fake-build', name: 'Fake Build', kind: 'build',
      price_monthly: '7777.00', price_once: null, deposit_usd: '333.50', price_unit: 'month', term_months: 6,
    });
    expect(o).toEqual({
      id: 'o9', slug: 'fake-build', name: 'Fake Build', kind: 'build',
      priceMonthly: 7777, priceOnce: null, deposit: 333.5, priceUnit: 'month', termMonths: 6,
    });
  });

  it('refuses a price unit it does not recognize rather than passing it on', () => {
    expect(groundedOfferFromRow({ id: 'o1', slug: 's', name: 'n', price_unit: 'per-fortnight' }).priceUnit).toBeNull();
  });

  it('defaults kind and tolerates a row with nothing but an id', () => {
    const o = groundedOfferFromRow({ id: 'o1' });
    expect(o.kind).toBe('plan');
    expect([o.priceMonthly, o.priceOnce, o.deposit, o.priceUnit, o.termMonths]).toEqual([null, null, null, null, null]);
  });

  it('does not carry the internal hour budget or the tenant', () => {
    const o = groundedOfferFromRow({ id: 'o1', slug: 's', name: 'n', tenant_id: 't1', delivery_hours_monthly: '40.00', ladder_rank: 2 });
    expect(Object.keys(o).sort()).toEqual(['deposit', 'id', 'kind', 'name', 'priceMonthly', 'priceOnce', 'priceUnit', 'slug', 'termMonths']);
  });
});

describe('offerPrices: the allow-set', () => {
  it('collects the recurring price, the one-time price and the deposit', () => {
    const set = offerPrices([offer({ priceMonthly: 7777, deposit: 333 }), offer({ id: 'o2', priceOnce: 9999 })]);
    expect([...set].sort((a, b) => a - b)).toEqual([333, 7777, 9999]);
  });

  it('an offer with no figure contributes nothing — not a zero', () => {
    expect(offerPrices([offer()]).size).toBe(0);
  });

  /** `$0` is a price, and a deliberate one, so it must be quotable when somebody chose it. */
  it('a chosen zero IS in the set', () => {
    expect(offerPrices([offer({ priceMonthly: 0 })]).has(0)).toBe(true);
  });

  it('no offers means no quotable amount at all', () => {
    expect(offerPrices([]).size).toBe(0);
  });

  it('two offers with the same figure collapse to one entry', () => {
    expect(offerPrices([offer({ priceMonthly: 7777 }), offer({ id: 'o2', priceOnce: 7777 })]).size).toBe(1);
  });
});

describe('offerPriceLine: how the price is stated to the model', () => {
  it('states the recurring price with its unit', () => {
    expect(offerPriceLine(offer({ priceMonthly: 7777, priceUnit: 'person' }))).toBe('$7,777 per person');
  });

  it('falls back to "per month" when no unit was set, rather than saying nothing', () => {
    expect(offerPriceLine(offer({ priceMonthly: 7777 }))).toBe('$7,777 per month');
  });

  it('says a one-time price is the whole price, so it is not read as a down payment', () => {
    expect(offerPriceLine(offer({ priceOnce: 9999 }))).toBe('$9,999 once, which is the whole price');
  });

  /**
   * The wording "on top of the recurring price" is load-bearing. A model shown two unrelated numbers presents
   * the smaller as a discount and quotes it instead of the price.
   */
  it('says the deposit is on top of the recurring price', () => {
    expect(offerPriceLine(offer({ priceMonthly: 7777, deposit: 333 })))
      .toBe('$7,777 per month; deposit $333 taken once, on top of the recurring price');
  });

  it('states the term, singular or plural', () => {
    expect(offerPriceLine(offer({ priceMonthly: 7777, termMonths: 1 }))).toContain('term 1 month');
    expect(offerPriceLine(offer({ priceMonthly: 7777, termMonths: 6 }))).toContain('term 6 months');
  });

  it('an offer with no figure reads "not priced" and never a dash or a zero', () => {
    expect(offerPriceLine(offer())).toBe('not priced');
  });
});
