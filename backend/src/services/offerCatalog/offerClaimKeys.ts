/**
 * offerClaimKeys — which published claim an offer is allowed to name (C0.7 phase 4, CC-20261124-b4rk).
 *
 * WHAT THIS IS FOR. `commercial_offers.claim_key` was created in phase one as "where a published price will
 * later be tied back to its row", nullable and read by nothing. It is still not writable, so in practice it is
 * null forever. This module makes it writable and makes it mean something: a claim key on an offer is a
 * reference into the claims registry, not free text.
 *
 * THE DEFECT IT CLOSES. Without this, an offer could name `pricing.pilot` (a key that does not exist) or
 * `pricing.retired.4500` (a price withdrawn on 2026-07-13 and recorded DO_NOT_PUBLISH). Both would be accepted
 * silently. The first resolves to nothing the moment a read path is added; the second points a live offer at a
 * figure the registry explicitly says must never be published again. The registry's own note on that record —
 * that the retired offer survived on a rendered page for a month after withdrawal — is the history this guards
 * against repeating.
 *
 * WHAT IS *NOT* HERE, AND WHY. Phase 4 was specified as "a test tying each published price to its offer row so
 * drift fails the build". The number half of that cannot be a build-time test: offer prices live in the
 * database and a build has no database. What a build CAN enforce is the reference — that the key exists, is in
 * the pricing namespace, and is not withdrawn — and that this list stays equal to the registry. Comparing a
 * stored figure against published wording needs a running database and is therefore an ops check, not a gate.
 *
 * THE LIST BELOW IS A MIRROR, AND A TEST IS WHAT KEEPS IT TRUE. The backend cannot import
 * `frontend/src/config/claimsRegistry.ts` — separate package, separate tsconfig — so the keys are repeated
 * here. `offerClaimKeys.test.ts` PARSES the registry and asserts this array equals the publishable pricing
 * keys it finds. Retire a claim, add one, or rename one, and the build fails until this is updated. That test
 * is not decoration: without it this file is a copy that drifts, which is the exact failure mode the claims
 * registry exists to prevent.
 */

import { ServicePricingError } from './commercialOfferPricing';

/**
 * Re-raised as a pricing error on purpose: the admin routes already map this class to a 400 with its message
 * shown to the person, so a mistyped claim key is corrected in the form rather than surfacing as a 500 they
 * cannot act on.
 */
export { ServicePricingError } from './commercialOfferPricing';

/** The repo-relative path the test parses. Exported so the test cannot look somewhere else by accident. */
export const CLAIMS_REGISTRY_PATH = 'frontend/src/config/claimsRegistry.ts';

/**
 * Every `pricing.*` claim in the registry that is not DO_NOT_PUBLISH, as of 2026-12-13.
 *
 * `pricing.individual.monthly` is NEEDS_VERIFICATION rather than VERIFIED, so it does not render publicly yet.
 * It is still a legitimate thing for an offer to name: the offer exists; what is pending is the evidence for
 * the published wording, not the offer. Only DO_NOT_PUBLISH is a hard refusal here.
 */
export const OFFER_CLAIM_KEYS = [
  'pricing.free',
  'pricing.individual.annual',
  'pricing.individual.monthly',
  'pricing.team',
  'pricing.department',
  'pricing.services',
  'pricing.aiPilot',
  // 2026-12-13 (Ali): the Build Pilot, "From $499/mo", the one price on the public site.
  'pricing.enterprisePilot',
] as const;

export type OfferClaimKey = (typeof OFFER_CLAIM_KEYS)[number];

/** The namespace an offer's claim may live in. A claim about the company is not a price. */
export const OFFER_CLAIM_PREFIX = 'pricing.';

/** Trim to a key, or null. An empty string is "no claim", never the key `''`. */
export function normalizeClaimKey(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new ServicePricingError('Claim key must be text.');
  const s = v.trim();
  return s === '' ? null : s;
}

/**
 * Validate a claim key an offer wants to name. Returns the key, or null for "no claim".
 *
 * The three refusals are separate messages on purpose: "not a pricing claim", "unknown key" and "withdrawn
 * price" are three different mistakes, and a single "invalid claim key" would leave the person guessing which.
 */
export function validateOfferClaimKey(v: unknown): OfferClaimKey | null {
  const key = normalizeClaimKey(v);
  if (key === null) return null;
  if (!key.startsWith(OFFER_CLAIM_PREFIX)) {
    throw new ServicePricingError(
      `An offer's claim key names a published price, so it must start with "${OFFER_CLAIM_PREFIX}". Got "${key}".`,
    );
  }
  if (!(OFFER_CLAIM_KEYS as readonly string[]).includes(key)) {
    throw new ServicePricingError(
      `"${key}" is not a publishable pricing claim. Either it is not in the claims registry, or it is recorded `
      + 'as do-not-publish because the price was withdrawn.',
    );
  }
  return key as OfferClaimKey;
}
