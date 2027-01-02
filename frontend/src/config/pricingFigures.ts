/**
 * pricingFigures.ts -- THE ONE OBJECT every price and program length on /pricing is read from
 * (Enterprise site v6, WS2.4).
 *
 * WHY ONE OBJECT. Aleem's redesigned Pricing page (kit src/pages/pricing.html, FACTS in
 * tools/build.py) carries his own copy of every figure. Prices are a commitment to clients, so
 * none of his figures ship until Ali confirms them against the price sheet (milestone M1). Until
 * then this object holds the live site's CURRENT figures, and the page reads nothing else:
 * PricingV2.test.tsx walks the rendered page and fails on any currency, duration or number that
 * is not one of these values (or a step number, the comparison count, or the labeled
 * illustration), and renders the page again with these values swapped to prove none is typed
 * into the markup.
 *
 * WHERE THE VALUES COME FROM. The prices are the claims registry's approved wording for '/pricing'
 * (claimsRegistry.ts, each one VERIFIED against the live site), so a price still changes in the
 * registry and every surface follows. The Guide length is the live site's ("A 6-month cohort" in
 * the Build / Guide / Train cards and the comparison table); v2Pricing.ts now builds those lines
 * from GUIDE_COHORT_LENGTH below instead of typing it.
 *
 * A null price means its claim is not publishable on '/pricing' today: the page then shows no
 * figure for that plan rather than a stale one (the rule the V2 page kept).
 *
 * CHANGING A FIGURE is Ali's decision (M1), not an implementation detail. When he answers, the
 * change is made here (or in the registry record) and nowhere else.
 */
import { ENTERPRISE_PILOT_PRICE, publicClaim } from './claimsRegistry';

export const PRICING_ROUTE = '/pricing';

/** The live Guide length, as the live cards word it. */
export const GUIDE_COHORT_LENGTH = '6-month';

export interface PricingFigures {
  /** Build's Pilot, as a line starts with it ("From $499/mo"). */
  readonly pilot: string;
  /** The same figure inside a sentence ("from $499/mo"). */
  readonly pilotInline: string;
  /** Guide's length ("6-month"). */
  readonly guideCohort: string;
  /** Platform license, the first tier ("Start" plan). */
  readonly start: string | null;
  /** One license, per person per month, billed annually. */
  readonly individual: string | null;
  /** Team and department, per seat per year. */
  readonly team: string | null;
  /** The department-scale seat price, worded as the registry words it. */
  readonly department: string | null;
  /** Build and Guide: no public figure ("Scoped on a call"). */
  readonly services: string | null;
}

export type PricingFigureKey = keyof PricingFigures;

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/**
 * The registry key behind each plan price, declared once: v2Pricing.ts PRICING_TIERS reads its
 * priceClaim / secondaryClaim from here, so a plan and its figure cannot name two records.
 */
export const TIER_CLAIMS = Object.freeze({
  start: 'pricing.free',
  individual: 'pricing.individual.annual',
  team: 'pricing.team',
  department: 'pricing.department',
});

export const PRICING_FIGURES: PricingFigures = Object.freeze({
  pilot: ENTERPRISE_PILOT_PRICE,
  pilotInline: lowerFirst(ENTERPRISE_PILOT_PRICE),
  guideCohort: GUIDE_COHORT_LENGTH,
  start: publicClaim(TIER_CLAIMS.start, PRICING_ROUTE),
  individual: publicClaim(TIER_CLAIMS.individual, PRICING_ROUTE),
  team: publicClaim(TIER_CLAIMS.team, PRICING_ROUTE),
  department: publicClaim(TIER_CLAIMS.department, PRICING_ROUTE),
  services: publicClaim('pricing.services', PRICING_ROUTE),
});

/** The plan cards: which figure each PRICING_TIERS entry shows (v2Pricing.ts keys). */
export const TIER_FIGURE: Readonly<Record<string, { readonly price: PricingFigureKey; readonly alt?: PricingFigureKey }>> = {
  free: { price: 'start' },
  individual: { price: 'individual' },
  team: { price: 'team', alt: 'department' },
};
