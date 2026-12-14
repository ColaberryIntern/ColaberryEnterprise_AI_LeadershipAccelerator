# CC-20261124-b4rk — Offer catalog, phase two: the admin entry surface

**Branch:** `workstream/offer-catalog-phase2` · **Base:** phase one (`workstream/offer-catalog-phase1`, PR #4882)

## What this is

Phase one created `commercial_offers` and `commercial_offer_service_links` and stopped, read by nothing.
Phase two adds the **admin screen that writes to them**, so the prices Colaberry actually sells can be
entered by a person and stored once.

**No price appears in this change.** `serviceOfferingPricing.ts` states the rule verbatim: *"Real prices are
entered by a person in the admin page and live only in the database; this repo is public, so no real price
may appear in code, seeds or tests."* Every figure in these tests is obviously fake (7777, 888, 111).

## Why a new table rather than pricing the 23 capability rows

Established before building, verified at line level:

| Surface | Reads | File |
|---|---|---|
| Gov-bid fit prompt | `status: 'active'` | `govCapabilityFitWithProof.ts:51` |
| Public `/government` page | `loadTenantServices(tenant, 'active')` | `publicGovServices.ts:295` |
| Marketplace scoring | `status: 'active'` | `scoringService.ts:33` |
| Proposal drafter's allowed prices | services by id, ids only from an `active` scan | `marketplaceBriefData.ts:17` |

`growth` reaches none of them — quoting included (`govCapabilityFit.ts:11-13`, Ali's decision 2026-10-16).
**There is no value of `status` that makes a row quotable while hiding it from gov-bid matching.** One field
cannot do both jobs. Three further reasons: two offers (system build, application build) map to the same
capability row, so one would overwrite the other; some offers map to no capability at all (project
management, weekly classes, the data-protection pack); and a capability row is not a commercial shape — a
term, a deposit-on-top and an hour budget would leak into the gov-fit prompt and the public page, which read
whole rows.

## Files

**Backend**
- `services/offerCatalog/commercialOfferPricing.ts` — the pure validator. **Re-exports** `ServicePricingError`,
  `PRICE_UNITS` and `MAX_AMOUNT_USD` from `factory/serviceOfferingPricing` rather than restating them, so the
  unit vocabulary cannot drift from the capability catalog's. Rule worth naming: **a recurring price with no
  unit is rejected**, validated on the MERGED row — "1,500" is not a price, "1,500 a month" is.
- `services/offerCatalog/commercialOfferCatalog.ts` — CRUD. Models loaded by `await import` inside each
  function, so importing this never inits the ORM. An offer is always created `draft`.
- `routes/admin/offerKit/commercialOfferSchemas.ts` — Zod, bounds imported from the validator. **`status` is
  absent from both bodies** so a form cannot publish in the same request that first types a price.
- `routes/admin/commercialOfferRoutes.ts` — `/api/admin/factory/offers*`, `requireSection('program')` on every
  route, tenant from the gov container and never the request body, failing CLOSED with 503. Create and patch
  both **enumerate** fields rather than spread: recorded in this session, a spread-on-patch/enumerate-on-create
  mismatch silently dropped `deposit` on every new service.
- Mounted in `routes/adminRoutes.ts`, not `factoryRoutes.ts` (556 lines, past the 500 ceiling) — the same
  reason `caseStudyServiceLinkRoutes` is mounted there, with its own comment saying so.

**Frontend**
- `services/commercialOfferApi.ts` — re-exports `ServicePriceUnit` from `serviceCatalogApi`.
- `components/admin/offerCatalog/OfferFormModal.tsx` — every number held as TEXT ('' = not entered, distinct
  from 0). On an EDIT, a numeric field the person did not change is OMITTED, so an edit opened from incomplete
  data cannot null out a stored price that was never on screen.
- `components/admin/offerCatalog/OfferCatalogTable.tsx` — `'Not priced'` for null, `'$0'` for zero.
- `components/admin/offerCatalog/OfferCapabilityModal.tsx` — ticking records a decision with the person's
  name; unticking records a refusal rather than deleting the row.
- `pages/admin/AdminOfferCatalogPage.tsx`, routed at `/admin/offer-catalog`.

## Defect found and fixed while testing

**`ladderRank` did not round-trip.** The server returns it (`offerPricingFromRow`), but the frontend
`CommercialOffer` type omitted it and `offerFormFrom` hardcoded `ladderRank: ''`. Not destructive — the
omit-on-edit rule meant a blank field was dropped rather than sent as null — but the stored position was
invisible in the form, which makes the ladder's own ordering unexplainable in the UI. Both fixed, and the
round-trip is now pinned by a test that names the field.

## The phase boundary, widened in this change

`ensureCommercialOfferSchema.test.ts` holds an allowlist of every file permitted to reference the offer
tables. Phase one permitted 5; phase two permits **15** and widens the list in the same diff, which is the
point of having it.

Phase two also adds the stronger half: a **`MUST_NOT_REFERENCE` list** asserted file by file — the proposal
drafter's allowed-price set, the brief data, the renderer, the two gov-fit modules, the public services page
and the capability catalog's own write path. None may learn about commercial offers. A flat allowlist would
pass if one of those were added to the permitted set by hand; this will not. **Nothing that prices a
customer's proposal reads the offer tables.** Phase three moves that read deliberately.

Writing the list caught a wrong path of my own: `services/govContracts/publicGovServices.ts` does not exist
(it is `services/factory/publicGovServices.ts`), and the existence assertion is what surfaced it — a
forbidden-file check that silently passes on a missing file proves nothing.

## Verification

| Check | Result |
|---|---|
| Phase one CI (PR #4882, `b1e6c8b31`) | **12 pass, 1 skip** — the two previously-failing checks now pass |
| Sweep harness: 5 assertions over the real tree | **5/5 pass**, 14,724 files in ~800 ms |
| Sweep harness mutations | see the table in the commit body |
| Express router stack shape the route test relies on | verified against express 4.22.1 (`^4.21.2` resolves there) |
| `tsc --noEmit` / jest locally | **NOT RUN** — no `node_modules` in this worktree, and installing one prunes the main checkout's. CI is the gate. |

## What is NOT done

- **No price is entered.** All 23 capability rows and every offer row remain unpriced; this ships the screen,
  not the data. Entering prices needs an admin session, which is Ali's to open.
- **Nothing reads the offer tables for quoting.** That is phase three.
- The repo's admin API token expired 2026-11-26, so no scripted write to the admin endpoints is possible.
