/**
 * serviceOfferingPricing - the pricing/delivery fields of a service offering (Marketplace Intake MK1.1,
 * CC-20261206-ab28): price_min, price_max, price_unit, typical_weeks, demo_url, and deposit_usd (C0.7).
 * Pure: no ORM, no I/O.
 *
 * Every field is optional and nullable. Empty means "not priced yet": the marketplace proposal drafter then writes the
 * literal "[PRICE: Ali to set]" rather than inventing a number. Real prices are entered by a person in the admin page
 * and live only in the database; this repo is public, so no real price may appear in code, seeds or tests.
 *
 * Failure modes handled: price_min > price_max (also across a PATCH that sends only one bound, because the check runs
 * on the MERGED values), an unknown unit, a non-integer or < 1 duration, a negative or absurd price, a negative or
 * absurd deposit, a non-http(s) demo link. Each raises ServicePricingError, which routes map to 400. Not handled
 * here: currency (USD assumed), and whether a deposit without a recurring price makes commercial sense - a one-off
 * project legitimately has a deposit and no retainer, so that pairing is a business judgment, not a data error.
 */

/**
 * What a price is charged against. 'person' was added in C0.7: the six-month cohort is sold per head, and with
 * only project/month/hour it had to be stored as a project price - which under-quotes a twenty-person cohort by
 * twenty times. A unit that cannot express the offer is worse than no price, because the proposal drafter trusts
 * the catalog absolutely. price_unit is plain TEXT with no CHECK constraint, so widening this list is the whole
 * change; the stored rows are untouched.
 */
export const PRICE_UNITS = ['project', 'month', 'hour', 'person'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

/** An amount above this is a typo, not a quote (one billion USD). Not a price: named so the price-agreement check (scripts/checkPriceAgreement.js) does not read it as a private price constant. */
export const MAX_AMOUNT_USD = 1_000_000_000;
/** Five years; a longer "typical" engagement is a data-entry error. */
export const MAX_WEEKS = 260;

export class ServicePricingError extends Error {
  constructor(message: string) { super(message); this.name = 'ServicePricingError'; }
}

/** The camelCased pricing shape the API reads and writes. `undefined` = not provided, `null` = cleared. */
export interface ServicePricing {
  priceMin?: number | null;
  priceMax?: number | null;
  priceUnit?: PriceUnit | null;
  typicalWeeks?: number | null;
  demoUrl?: string | null;
  /** C0.7: taken once at the start, ON TOP of the recurring price. Not a substitute for it. */
  deposit?: number | null;
}

/** The snake_case columns, exactly as stored. */
export interface ServicePricingColumns {
  price_min: number | null;
  price_max: number | null;
  price_unit: PriceUnit | null;
  typical_weeks: number | null;
  demo_url: string | null;
  deposit_usd: number | null;
}

/** The stored row as it arrives from pg: NUMERIC columns come back as strings, so any column may be a string. */
export type StoredPricing = Partial<Record<keyof ServicePricingColumns, string | number | null>>;

/** pg returns NUMERIC as a string; normalize any stored value to number | null. */
export function toMoney(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Read the stored columns into the API shape (always all five keys, null when unset). */
export function pricingFromRow(r: Record<string, unknown>): Required<ServicePricing> {
  return {
    priceMin: toMoney(r.price_min),
    priceMax: toMoney(r.price_max),
    priceUnit: (PRICE_UNITS as readonly string[]).includes(String(r.price_unit)) ? (r.price_unit as PriceUnit) : null,
    typicalWeeks: typeof r.typical_weeks === 'number' ? r.typical_weeks : toMoney(r.typical_weeks),
    demoUrl: typeof r.demo_url === 'string' && r.demo_url !== '' ? r.demo_url : null,
    deposit: toMoney(r.deposit_usd),
  };
}

function checkPrice(label: string, v: number | null): void {
  if (v === null) return;
  if (!Number.isFinite(v) || v < 0 || v > MAX_AMOUNT_USD) throw new ServicePricingError(`${label} must be between 0 and ${MAX_AMOUNT_USD}.`);
}

function checkDemoUrl(v: string | null): void {
  if (v === null) return;
  let u: URL;
  try { u = new URL(v); } catch { throw new ServicePricingError('Demo link must be a full https:// or http:// address.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ServicePricingError('Demo link must start with https:// or http://.');
}

/**
 * Merge a patch over the stored columns and validate the RESULT. Returns the columns to write.
 * `undefined` in the patch keeps the stored value; `null` clears it.
 */
export function mergePricing(stored: StoredPricing, patch: ServicePricing): ServicePricingColumns {
  const cur = pricingFromRow(stored as Record<string, unknown>);
  const pick = <K extends keyof ServicePricing>(k: K): Required<ServicePricing>[K] =>
    (patch[k] === undefined ? cur[k] : (patch[k] as Required<ServicePricing>[K]));
  const out: ServicePricingColumns = {
    price_min: pick('priceMin'),
    price_max: pick('priceMax'),
    price_unit: pick('priceUnit'),
    typical_weeks: pick('typicalWeeks'),
    demo_url: typeof pick('demoUrl') === 'string' ? (pick('demoUrl') as string).trim() || null : null,
    deposit_usd: pick('deposit'),
  };
  checkPrice('Minimum price', out.price_min);
  checkPrice('Maximum price', out.price_max);
  checkPrice('Deposit', out.deposit_usd);
  if (out.price_min !== null && out.price_max !== null && out.price_min > out.price_max) {
    throw new ServicePricingError('Minimum price cannot be more than the maximum price.');
  }
  if (out.price_unit !== null && !(PRICE_UNITS as readonly string[]).includes(out.price_unit)) {
    throw new ServicePricingError(`Price unit must be one of: ${PRICE_UNITS.join(', ')}.`);
  }
  if (out.typical_weeks !== null && (!Number.isInteger(out.typical_weeks) || out.typical_weeks < 1 || out.typical_weeks > MAX_WEEKS)) {
    throw new ServicePricingError(`Typical weeks must be a whole number from 1 to ${MAX_WEEKS}.`);
  }
  checkDemoUrl(out.demo_url);
  return out;
}

/** True when the patch carries any pricing key (so an unrelated edit never re-validates stored pricing). */
export function touchesPricing(patch: ServicePricing): boolean {
  return (['priceMin', 'priceMax', 'priceUnit', 'typicalWeeks', 'demoUrl', 'deposit'] as const).some((k) => patch[k] !== undefined);
}
