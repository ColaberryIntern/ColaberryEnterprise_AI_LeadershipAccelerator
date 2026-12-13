# CC-20261124-b4rk — C0.7 phase 3: the proposal drafter prices from offers

**Date:** 2026-12-12 · **Branch:** `workstream/offer-prices-phase3` · **Base:** `48fb4906a`

## What changed

The set of amounts an AI proposal draft is allowed to state now comes from the **commercial offer catalog**
(`commercial_offers`), not from the capability rows (`service_offerings.price_min / price_max / deposit_usd`).

| Before | After |
|---|---|
| `catalogPrices(g.services)` | `catalogPrices(g.offers)` |
| The prompt's `SERVICES` block carried both the description and the price | `SERVICES` describes the work; a new `OFFERS` block states every price |
| A price on a capability row was quotable | Only an **active** offer with a **confirmed** link to a matched capability is quotable |

### Why it had to move

A capability row answers "can we do this". It is the row the gov-bid fit prompt and the public `/government`
page read, and it holds exactly one price. The price list does not fit there:

- two offers can sell the same capability, and the second would overwrite the first;
- some offers deliver no capability at all, so they have nowhere to be stored;
- a term, a deposit-on-top and an internal hour budget would leak into the gov prompt and the public page,
  because both read whole rows.

### Why this is safe to ship today

In production **all 23 capability rows are unpriced**, so `catalogPrices()` has been returning an empty set and
every milestone already reads `[PRICE: Ali to set]`. Pointing it at offers cannot make a live proposal worse.
It starts working the moment somebody publishes an offer in `/admin/offer-catalog`.

## Files

| File | Change |
|---|---|
| `backend/src/services/offerCatalog/offerPriceGrounding.ts` | NEW, pure: `GroundedOffer`, `groundedOfferFromRow`, `offerPrices`, `offerPriceLine`. No DB import, so the checker that consumes it stays unit-testable. |
| `backend/src/services/offerCatalog/commercialOfferCatalog.ts` | `offersForServices({ tenantId, serviceIds })` — active offers with confirmed links, two model queries, tenant re-applied on the offer query. |
| `backend/src/services/marketplace/draftProposalCheck.ts` | `DraftGrounding.offers` (required, not optional); `catalogPrices` takes offers. |
| `backend/src/services/marketplace/draftProposalRender.ts` | `SERVICES` loses its price text; new `OFFERS` block; the milestone rule names OFFERS and says services carry no price; flag copy reworded. |
| `backend/src/services/marketplace/draftProposalIo.ts` | Loads offers alongside facts, personnel and case studies. |
| `backend/src/db/__tests__/ensureCommercialOfferSchema.test.ts` | Phase boundary moved, and the needle **widened**. |
| tests | New `offerPriceGrounding.test.ts` (25 cases), 6 new `offersForServices` cases, rewritten price block in `draftProposalCheck.test.ts`. |

### The guard change is the part worth reviewing

`offers` is a **required** field on `DraftGrounding`. A caller that forgets to load offers fails the build
instead of silently grounding no price.

The phase test's `NEEDLE` was widened from table and model names to also match `offerPriceGrounding`,
`GroundedOffer` and `offersForServices`. It had to be: the drafter reaches the catalog through those names, none
of which contains a table or model name. Left as it was, the guard would have reported the drafter clean on the
very commit that pointed it at offers.

Still forbidden, asserted file by file: `govCapabilityFit.ts`, `govCapabilityFitWithProof.ts`,
`publicGovServices.ts`, `serviceCatalog.ts` — and `marketplaceBriefData.ts`, because the brief page still shows
the capability price range and moving that is a separate decision.

## Verification

| Check | Result |
|---|---|
| Phase-boundary sweep harness | **5/5 pass**, 14,739 files |
| Mutations against the committed tree | see the PR body |
| `scripts/checkPriceAgreement.js --self-test` | 35/35 |
| `scripts/checkPriceAgreement.js` real run | clean (2 known ESC-002 deviations reported as expected) |
| Added-line scan for approved prices, with a control | 0 hits (two found in comments and removed) |
| Added-line secret scan, with a control | 0 hits |
| `tsc --noEmit`, jest | **NOT RUN LOCALLY** — no `node_modules` in this worktree, and `npm install` inside a worktree prunes the main checkout's. CI is the gate. |

## Not done, deliberately

- **No price is entered.** The catalog holds no offer rows; this only decides where a price would be read from.
- **The allow-set is still flat across the brief's offers**, not per-milestone. A figure on one offer may appear
  on any line. That was equally true of the capability set it replaces.
- **The brief page still reads capability prices.** Separate decision, still guarded.
