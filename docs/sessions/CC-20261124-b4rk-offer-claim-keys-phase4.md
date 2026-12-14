# CC-20261124-b4rk — C0.7 phase 4: an offer names the claim it is published as

**Date:** 2026-12-13 · **Branch:** `workstream/offer-claim-keys-phase4` · **Base:** `6115ef0de`

## What phase 4 was asked for, and what is actually enforceable

The plan said: *"a test tying each published claims-registry price to its offer row so drift fails the build."*

**The number half of that cannot be a build-time test.** Offer prices live in `commercial_offers` in the
database; a build has no database. A test that compared a registry figure against an offer row would either
need a live connection (not a unit test) or a copy of the price in the repo — and `serviceOfferingPricing.ts`
states the rule plainly: *"Real prices are entered by a person in the admin page and live only in the database;
this repo is public, so no real price may appear in code, seeds or tests."*

So what is enforced is the **reference**, not the number: an offer names the claim it is published as, that name
must be a claim that exists and is publishable, and the list of publishable claims is **derived from the
registry by the test** rather than retyped.

### Two things found while scoping it

1. **7 of the 9 `pricing.*` claims are training prices**, governed by `v2Pricing.ts` and
   `scripts/checkPriceAgreement.js` — not enterprise offers.
2. **`pricing.aiPilot` is the only claim that corresponds to an enterprise offer**, and it is already guarded
   end to end by the check built in PR #4861.

The six approved enterprise prices are **not in the registry at all**. Whether they go on the website is still
Ali's open decision, so phase 4 builds the join and publishes nothing.

## Files

| File | Change |
|---|---|
| `backend/src/services/offerCatalog/offerClaimKeys.ts` | NEW: `CLAIMS_REGISTRY_PATH`, `OFFER_CLAIM_KEYS`, `OfferClaimKey`, `OFFER_CLAIM_PREFIX`, `normalizeClaimKey`, `validateOfferClaimKey`. Re-exports `ServicePricingError` so the routes already map a refusal to 400. |
| `backend/src/services/offerCatalog/commercialOfferCatalog.ts` | `claimKey` on create (enumerated) and patch (resolved up front with the pricing, so a refusal precedes any assignment). |
| `backend/src/routes/admin/offerKit/commercialOfferSchemas.ts` | `claimKey: z.string().max(120).nullable().optional()` — shape only. |
| `backend/src/routes/admin/commercialOfferRoutes.ts` | `claimKey` added to **both** enumerations, per the in-file note that create and patch must stay symmetrical. |
| `frontend/src/components/admin/offerCatalog/OfferFormModal.tsx` | `PUBLISHED_CLAIMS` derived from `CLAIMS`, so a withdrawn claim can never appear in the dropdown; new "Published as" select; `NUMERIC_KEYS` renamed `OMIT_IF_UNCHANGED`. |
| `frontend/src/services/commercialOfferApi.ts` | `claimKey?: string \| null`. |
| tests | 13 new cases in `offerClaimKeys.test.ts`, 9 `claim_key` cases in `commercialOfferCatalog.test.ts`, 4 in `OfferFormModal.test.tsx`. |
| `backend/src/db/__tests__/ensureCommercialOfferSchema.test.ts` | `offerClaimKeys.ts` allowlisted — it names the column in documentation only and reads no offer row. |

### Three refusals, not one

`validateOfferClaimKey` gives a different message for each mistake: not a pricing claim, unknown key, withdrawn
price. These are three different mistakes, and a single "invalid claim key" would leave the person guessing
which one they made.

### The load-bearing test

`offerClaimKeys.test.ts` parses `claimsRegistry.ts` with
`/key:\s*'([^']+)'[\s\S]{0,400}?verification:\s*'([A-Z_]+)'/g` (read as `latin1`) and asserts that
`OFFER_CLAIM_KEYS` equals **every** `pricing.*` claim that is not `DO_NOT_PUBLISH`. Retire a claim, add one, or
rename one, and the build fails. An anti-vacuous guard asserts the parse really found the registry (>20 claims,
>5 pricing claims) so a regex that matched nothing could not pass.

## Verification

| Check | Result |
|---|---|
| `offerClaimKeys.test.ts` | 13/13 pass |
| Offer suites (`offerCatalog|offerKit|ensureCommercialOffer|commercialOffer`) | 6 suites, 167/167 pass |
| New frontend cases (node env, `-t registry`) | 4 passed, 20 skipped |
| Phase-boundary sweep harness | 5/5 PASS, 14,751 files, 21 allowlisted |
| `checkPriceAgreement.js --self-test` | 35/35 |
| `checkPriceAgreement.js` real run | clean |
| Added-line approved-figure scan (control fires) | 0 |
| Added-line secret scan (control fires) | 0 |
| gitleaks (pre-commit hook) | no leaks found |

### Mutation test of the derivation guard (6/6 caught, tree clean after each)

| # | Mutation | Result |
|---|---|---|
| 1 | A `DO_NOT_PUBLISH` key added to `OFFER_CLAIM_KEYS` | CAUGHT |
| 2 | A publishable key removed from the list | CAUGHT |
| 3 | Registry retires a claim, backend list unchanged | CAUGHT |
| 4 | Validator drops the membership check | CAUGHT |
| 5 | Validator drops the pricing-namespace check | CAUGHT |
| 6 | Registry path pointed at a missing file (vacuous pass) | CAUGHT |

Mutation 3 is the one the test exists for: it is the drift the plan asked to catch, in the half that a build can
actually see.

## Not verified here

`tsc --noEmit` and the form's 2 rendering tests could not run in this worktree — the borrowed jsdom environment
version-mismatches, and `npm install` inside a worktree prunes the main checkout's `node_modules`. CI is the
gate for both.

## Known blind spot, disclosed rather than hidden

The added-line price scanner's negative lookbehind `(?<![\d.,$])` never matches a figure preceded by a dot, so
`pricing.retired.4500` (5 occurrences in the added lines) was not counted. Verified the key is already public on
`origin/main` and names a **withdrawn** price, so it is not a new disclosure.
