/**
 * offerPriceGrounding — every amount a proposal is allowed to state, taken from the commercial offer catalog
 * instead of from a capability row (C0.7 phase 3, CC-20261124-b4rk).
 *
 * WHY THIS MOVED. Until now the allowed-price set came from `service_offerings.price_min / price_max /
 * deposit_usd`. A capability row answers "can we do this" — it is the row the gov-bid fit prompt and the public
 * /government page read — and it holds exactly one price. That cannot carry the price list:
 *
 *   - two offers can sell the same capability (a system build and an application build both deliver
 *     "Enterprise AI Build"), and the second would overwrite the first;
 *   - some offers deliver no capability at all (project management, weekly classes, the data-protection pack),
 *     so they have nowhere to be stored;
 *   - a term, a deposit-on-top and an hour budget would leak into the gov prompt and the public page, because
 *     both read whole rows.
 *
 * In production all 23 capability rows are unpriced, so this set has been EMPTY and every milestone already
 * reads the placeholder. Pointing it at offers therefore cannot make a live proposal worse; it starts working
 * the moment a person publishes an offer in the admin page.
 *
 * PURE ON PURPOSE: no database import, so the checker that consumes this stays unit-testable without one. The
 * query that produces these rows lives in commercialOfferCatalog, which already owns the I/O.
 *
 * STILL A PERMISSION LIST, NOT A PER-LINE PRICE. The set is flat across every offer matched to the brief, so a
 * figure that belongs to one offer may legally appear on any milestone. That was true of the capability set too;
 * narrowing it to per-line is a separate change, and not one this phase pretends to have made.
 *
 * Real prices live only in the database. This repo is public, so no real price appears here or in the tests.
 */
import { offerPricingFromRow, type PriceUnit } from './commercialOfferPricing';

/** One publishable offer, reduced to what a proposal is allowed to know about it. */
export interface GroundedOffer {
  id: string;
  slug: string;
  name: string;
  /** 'plan' | 'add_on' | 'build' and so on: unconstrained in the schema, so it is carried, not interpreted. */
  kind: string;
  /** The recurring charge, per `priceUnit`. */
  priceMonthly: number | null;
  /** A charge that is the WHOLE price and recurs never, such as an audit. */
  priceOnce: number | null;
  /** A down payment taken once ON TOP of the recurring price. Deliberately not merged with the two above. */
  deposit: number | null;
  priceUnit: PriceUnit | null;
  termMonths: number | null;
}

/**
 * Map a stored row. NUMERIC columns arrive from pg as strings, which is why the money fields go through
 * `offerPricingFromRow` rather than being read off the row directly: a price quoted as "2750.00" would not
 * match the number 7777 in the allow-set, and the violation would look like the model's fault.
 */
export function groundedOfferFromRow(r: Record<string, unknown>): GroundedOffer {
  const p = offerPricingFromRow(r);
  return {
    id: String(r.id),
    slug: String(r.slug ?? ''),
    name: String(r.name ?? ''),
    kind: String(r.kind ?? 'plan'),
    priceMonthly: p.priceMonthly,
    priceOnce: p.priceOnce,
    deposit: p.deposit,
    priceUnit: p.priceUnit,
    termMonths: p.termMonths,
  };
}

/**
 * Every amount a proposal may state. The deposit belongs here: before it was in the allow-set a draft that
 * CORRECTLY quoted the down payment had that figure flagged as invented, which is the opposite of the rule.
 * An offer with no figure at all contributes nothing rather than a zero — `$0` is a price, and not one anybody
 * chose here.
 */
export function offerPrices(offers: readonly GroundedOffer[]): Set<number> {
  return new Set(
    offers
      .flatMap((o) => [o.priceMonthly, o.priceOnce, o.deposit])
      .filter((n): n is number => typeof n === 'number'),
  );
}

const money = (n: number): string => `$${n.toLocaleString('en-US')}`;

/**
 * How one offer's price is stated to the model. The deposit is spelled out as "on top of the recurring price"
 * because a model shown two numbers with no relation between them reads the smaller one as a discount and
 * quotes it instead of the price.
 */
export function offerPriceLine(o: GroundedOffer): string {
  const parts: string[] = [];
  if (o.priceMonthly !== null) parts.push(`${money(o.priceMonthly)} per ${o.priceUnit ?? 'month'}`);
  if (o.priceOnce !== null) parts.push(`${money(o.priceOnce)} once, which is the whole price`);
  if (o.deposit !== null) parts.push(`deposit ${money(o.deposit)} taken once, on top of the recurring price`);
  if (o.termMonths !== null) parts.push(`term ${o.termMonths} month${o.termMonths === 1 ? '' : 's'}`);
  return parts.length ? parts.join('; ') : 'not priced';
}
