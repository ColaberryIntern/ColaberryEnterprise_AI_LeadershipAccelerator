/**
 * commercialOfferPricing — the commercial fields of an offer. Pure: no ORM, no I/O.
 *
 * REUSES the capability catalog's primitives rather than restating them: `ServicePricingError` (so routes keep
 * one error-to-400 mapping), `MAX_AMOUNT_USD` (so "absurd amount" means the same thing in both catalogs),
 * `toMoney` (pg returns NUMERIC as a string) and `PRICE_UNITS` (the single vocabulary for what a price is
 * charged against). A second copy of any of those would be a second source of truth that drifts: an earlier
 * draft of this work did declare its own unit list, and it had already lost `hour` before anyone noticed.
 *
 * WHAT AN OFFER HAS THAT A CAPABILITY DOES NOT:
 *
 *   priceMonthly + priceUnit — the recurring charge and what it is per. A cohort seat is per person, a
 *                              retainer per month. One figure, not a band: the capability catalog carries
 *                              min/max because a bid is quoted as a range, but a published plan is one price.
 *   priceOnce               — a charge that IS the whole price and recurs never, such as an audit.
 *   deposit                 — a down payment taken once ON TOP of the recurring price. Kept apart from
 *                              priceOnce deliberately: collapsing them loses the distinction between "this is
 *                              all you pay" and "this is what you pay before the monthly starts", and that is
 *                              exactly how a five-figure charge goes missing from a quote.
 *   termMonths              — a fixed-length engagement. Null means open-ended, not zero months.
 *   deliveryHoursMonthly    — the internal hour budget a margin is computed from. Never published.
 *
 * NOT VALIDATED HERE, on purpose: whether a priced shape makes commercial sense. A deposit with no recurring
 * price is a legitimate one-off project; a recurring price with no deposit is a legitimate retainer; an offer
 * with no price at all is an offer nobody has priced yet, which is what every row means on the day the table
 * is created. Rejecting those would be this module deciding business policy from inside a validator.
 *
 * Empty means NOT PRICED YET, never free. Real prices are entered by a person in the admin page and live only
 * in the database; this repo is public, so no real price appears in code, seeds or tests.
 */
import {
  MAX_AMOUNT_USD,
  PRICE_UNITS,
  ServicePricingError,
  toMoney,
  type PriceUnit,
} from '../factory/serviceOfferingPricing';

export { ServicePricingError, PRICE_UNITS, MAX_AMOUNT_USD };
export type { PriceUnit };

/** Ten years. A longer fixed term is a data-entry error, not an engagement. */
export const MAX_TERM_MONTHS = 120;

/**
 * About twenty-nine full-time people (a month of one person's time is roughly 173 hours). A delivery budget
 * above that is a typo rather than a budget. Deliberately generous: nobody has ever time-tracked a delivery
 * hour in this company, so a tight ceiling here would be a guess dressed as a rule.
 */
export const MAX_HOURS_MONTHLY = 5000;

/** Display order on the ladder. Bounded only so a stray paste cannot land an offer at position 10^9. */
export const MAX_LADDER_RANK = 999;

/** The camelCased commercial shape the API reads and writes. `undefined` = not provided, `null` = cleared. */
export interface OfferPricing {
  priceMonthly?: number | null;
  priceOnce?: number | null;
  deposit?: number | null;
  priceUnit?: PriceUnit | null;
  termMonths?: number | null;
  deliveryHoursMonthly?: number | null;
  ladderRank?: number | null;
}

/** The snake_case columns, exactly as stored. */
export interface OfferPricingColumns {
  price_monthly: number | null;
  price_once: number | null;
  deposit_usd: number | null;
  price_unit: PriceUnit | null;
  term_months: number | null;
  delivery_hours_monthly: number | null;
  ladder_rank: number | null;
}

/** The stored row as pg returns it: NUMERIC columns arrive as strings, so any column may be a string. */
export type StoredOfferPricing = Partial<Record<keyof OfferPricingColumns, string | number | null>>;

/** Every key this module owns, in one place, so `touchesOfferPricing` and the merge cannot fall out of step. */
export const OFFER_PRICING_KEYS = [
  'priceMonthly', 'priceOnce', 'deposit', 'priceUnit', 'termMonths', 'deliveryHoursMonthly', 'ladderRank',
] as const;

/** Read the stored columns into the API shape (always every key, null when unset). */
export function offerPricingFromRow(r: Record<string, unknown>): Required<OfferPricing> {
  return {
    priceMonthly: toMoney(r.price_monthly),
    priceOnce: toMoney(r.price_once),
    deposit: toMoney(r.deposit_usd),
    priceUnit: (PRICE_UNITS as readonly string[]).includes(String(r.price_unit)) ? (r.price_unit as PriceUnit) : null,
    termMonths: typeof r.term_months === 'number' ? r.term_months : toMoney(r.term_months),
    deliveryHoursMonthly: toMoney(r.delivery_hours_monthly),
    ladderRank: typeof r.ladder_rank === 'number' ? r.ladder_rank : toMoney(r.ladder_rank),
  };
}

function checkAmount(label: string, v: number | null): void {
  if (v === null) return;
  if (!Number.isFinite(v) || v < 0 || v > MAX_AMOUNT_USD) {
    throw new ServicePricingError(`${label} must be between 0 and ${MAX_AMOUNT_USD}.`);
  }
}

function checkWholeNumber(label: string, v: number | null, max: number): void {
  if (v === null) return;
  if (!Number.isInteger(v) || v < 1 || v > max) {
    throw new ServicePricingError(`${label} must be a whole number from 1 to ${max}.`);
  }
}

/**
 * Merge a patch over the stored columns and validate the RESULT, returning the columns to write.
 *
 * Validating the merged values rather than the patch is the point: a PATCH that sends only `priceUnit` is
 * still checked against the stored `priceMonthly`, so an edit cannot leave a row in a state no create would
 * have accepted. `undefined` in the patch keeps the stored value; `null` clears it.
 */
export function mergeOfferPricing(stored: StoredOfferPricing, patch: OfferPricing): OfferPricingColumns {
  const cur = offerPricingFromRow(stored as Record<string, unknown>);
  const pick = <K extends keyof OfferPricing>(k: K): Required<OfferPricing>[K] =>
    (patch[k] === undefined ? cur[k] : (patch[k] as Required<OfferPricing>[K]));

  const out: OfferPricingColumns = {
    price_monthly: pick('priceMonthly'),
    price_once: pick('priceOnce'),
    deposit_usd: pick('deposit'),
    price_unit: pick('priceUnit'),
    term_months: pick('termMonths'),
    delivery_hours_monthly: pick('deliveryHoursMonthly'),
    ladder_rank: pick('ladderRank'),
  };

  checkAmount('Recurring price', out.price_monthly);
  checkAmount('One-time price', out.price_once);
  checkAmount('Deposit', out.deposit_usd);
  checkAmount('Delivery hours a month', out.delivery_hours_monthly);
  if (out.delivery_hours_monthly !== null && out.delivery_hours_monthly > MAX_HOURS_MONTHLY) {
    throw new ServicePricingError(`Delivery hours a month must be ${MAX_HOURS_MONTHLY} or fewer.`);
  }
  if (out.price_unit !== null && !(PRICE_UNITS as readonly string[]).includes(out.price_unit)) {
    throw new ServicePricingError(`Price unit must be one of: ${PRICE_UNITS.join(', ')}.`);
  }
  // A recurring price with no unit cannot be quoted: "1,500" is not a price, "1,500 a month" is. The reverse
  // is harmless (a unit with no amount is a half-filled draft), so it is allowed.
  if (out.price_monthly !== null && out.price_unit === null) {
    throw new ServicePricingError('A recurring price needs a unit: say what it is charged per.');
  }
  checkWholeNumber('Term in months', out.term_months, MAX_TERM_MONTHS);
  checkWholeNumber('Ladder position', out.ladder_rank, MAX_LADDER_RANK);
  return out;
}

/** True when the patch carries any commercial key, so an unrelated edit never re-validates stored pricing. */
export function touchesOfferPricing(patch: OfferPricing): boolean {
  return OFFER_PRICING_KEYS.some((k) => patch[k] !== undefined);
}
