# CC-20261124-b4rk — Offer catalog, phase one: a store for what we sell

**Date:** 2026-12-12
**Session:** CC-20261124-b4rk
**Branch:** `workstream/offer-catalog-phase1`

## What changed

Two additive new tables and their Sequelize models, read by nothing. `service_offerings` — the capability
catalog — is untouched except as a foreign-key parent.

| File | Change |
|---|---|
| `backend/src/db/ensureCommercialOfferSchema.ts` | NEW. `commercial_offers` + `commercial_offer_service_links`, 7 statements, every one `CREATE ... IF NOT EXISTS`. No `ALTER` at all. |
| `backend/src/models/CommercialOffer.ts` | NEW. 19 attributes; every price field nullable. |
| `backend/src/models/CommercialOfferServiceLink.ts` | NEW. 9 attributes; `state` defaults to `suggested`. |
| `backend/src/db/__tests__/ensureCommercialOfferSchema.test.ts` | NEW. 15 tests across two suites: DDL/model parity, the additive guarantee, and the phase boundary. |
| `backend/src/server.ts` | Registered last in the ensure chain (+12 lines, 1 import). Last because its foreign keys name `service_offerings`. |

## Why a new table instead of new rows in `service_offerings`

One `status` field on a capability row already drives four separate surfaces at once. Verified at line level:

| Surface | Reads | File |
|---|---|---|
| Gov-bid fit prompt | `status: 'active'` | `govCapabilityFitWithProof.ts:51` |
| Public `/government` page | `loadTenantServices(tenant, 'active')` | `publicGovServices.ts:295` |
| Marketplace scoring | `status: 'active'` | `scoringService.ts:33` |
| Proposal drafter's allowed prices | services selected by id, ids sourced only from an `active` scan | `marketplaceBriefData.ts:17` |

`growth` reaches none of them, quoting included (`govCapabilityFit.ts:11-13`, Ali's decision of 2026-10-16).
So **there is no value of `status` that makes a row quotable while keeping it out of government bid matching**,
which is exactly what a commercial price list needs. One field cannot do both jobs.

Three further reasons a new row was the wrong answer rather than the untidy one:

1. **Two offers share one capability.** A system build and an application build are different prices, terms and
   deposits, and both deliver "Enterprise AI Build & System Modernization". One row holds one price, so one of
   the two silently overwrites the other. The link table being many-to-many is what fixes this.
2. **Some offers map to no capability at all** — project management, weekly classes, a data-protection pack.
3. **A capability row is not a commercial shape.** An offer needs a term, a one-off deposit alongside a
   recurring price, and an hour budget. Bolting those on would push them into the gov-fit prompt and the public
   page, which read whole rows.

## Two things I had told Ali that were wrong, corrected here

- **"The 23 capability rows are misfiled under `Refactored.ai`."** They are not. `refactored` is the hard-coded
  catalog tenant, resolved by a fixed slug in `factoryDemoContainer.ts:85-95` and never taken from a request.
  The consequence is the opposite of what I implied: a new row must sit under that tenant or it is invisible
  everywhere. (The new tables are `tenant_id`-scoped for the same reason, with no row seeded.)
- **"`brand_offer_policies` is the governance bridge."** It is the learner and brand marketing-eligibility
  layer read by the Growth Journey modules. Zero code connects `offer_families` / `brand_offer_policies` to
  `service_offerings`. Using it for delivery pricing would couple the price list to the learner funnel.

## The phase boundary, asserted mechanically

The value of stopping at a store is that it is revertible without touching a live path — and that claim is only
worth making if something checks it. A module-scope sweep of `backend/src` + `frontend/src` (14,711 files)
asserts the set of files referencing the offer store equals a five-entry allowlist: the schema, the two models,
this test, and the boot registration. A later phase widens the allowlist in the same change that starts
reading, so the widening is visible in the diff rather than implied by it.

The sweep runs at module scope, not inside an `it()`, because `bootSchemaCreatable.test.ts` records that a walk
of the backend tree alone "costs about ten seconds" and this project does not raise jest's 5s default timeout.
Module evaluation is not bound by it. Measured at **1,615 ms** in Node 26, with a 60s timeout on the assertion
as a second line of defence.

## No real price is in this repository

The repo is public. `serviceOfferingPricing.ts` states the rule: *"Real prices are entered by a person in the
admin page and live only in the database; this repo is public, so no real price may appear in code, seeds or
tests."* Every price column here is nullable with no default, nothing is seeded, and a test strips
`NUMERIC(p,s)` precision from each statement and then rejects any surviving 3+ digit number or `$`.

`price_unit` deliberately has **no constant list of its own**. A first draft declared one, and it diverged from
the canonical `PRICE_UNITS` in `serviceOfferingPricing.ts:24` (it omitted `hour`) — a second source of truth
for the same idea, which would have let the database store a row the type said could not exist. Removed; the
column is plain TEXT with no CHECK, exactly as on the capability catalog, so admin entry reuses that validator.

## Verification

| Check | Result |
|---|---|
| DDL↔model column parity, both tables | **19/19 and 9/9**, no column on either side the other lacks |
| Guard harness: 9 assertions against the real DDL | **9/9 pass** |
| Guard harness: 13 mutations, each must be caught | **13/13 caught** |
| Allowlist sweep | 14,711 files walked in 1,615 ms; **5 referencing files == the allowlist** |
| Allowlist mutation (a sixth file reads the store) | **caught** |
| `scripts/checkPriceAgreement.js --self-test` | **35/35**; real run clean |
| TypeScript parse (Node 26 type stripping) | all four files parse; **control error planted and caught** before trusting it |
| `tsc --noEmit` (CI) | **PASS** - Backend, Frontend and Test-file typecheck all green on `bc9bab4a5` |
| Backend unit tests (CI, first run) | **FAILED on 2 suites, both mine.** Fixed in the follow-up commit; see below |
| `tsc --noEmit`, jest, locally | **NOT RUN.** This worktree has no `node_modules`, and installing one inside a worktree prunes the main checkout's. CI is the gate. |

### Two bugs the harness found before CI did

Both were in the test's own regexes, and both would have failed CI on correct DDL — the failure mode that gets
a guard deleted rather than fixed.

| Bug | Cause | Fix |
|---|---|---|
| "alters no pre-existing table" failed, reporting the touched table as `DELETE` | one pattern looked for an optional `ON <table>` anywhere in the statement and read the `ON DELETE CASCADE` inside the link table's body | match `CREATE TABLE` and `CREATE INDEX` separately |
| "every price column nullable" failed on `price_monthly` | the pattern anchored `NUMERIC(p,s)` to end-of-line; column definitions inside a `CREATE TABLE` body carry a trailing comma | allow an optional trailing comma |

## What this does NOT do

- **Nothing reads the tables.** No admin entry, no quoting from them, no published price tied to a row.
- **No offer, add-on or mapping is stored.** The tables are created empty and stay empty until a person enters
  them through an admin page that this change does not build.
- **The offer-to-capability mapping remains unconfirmed.** It was one engineer's reading of 23 capability
  names, which is why a link is born `suggested` with its reasoning recorded and only a person moves it to
  `confirmed`. A mapping that read as approved would put an offer's hour budget against the wrong work.
- **No delivery hour has ever been time-tracked**, so `delivery_hours_monthly` is nullable rather than
  pre-filled. A guessed number stored as fact is worse than an empty column.

## Still open from earlier in this session

- The `deposit_usd` column from PR #4868 is **merged but not in production** — the running backend image
  predates the merge and a later merge's image build came back cancelled.
- The approved readiness audit lands on the same figure as the already-published AI Pilot price: one number,
  two different offers. A pricing decision, not a code change.

## What CI caught that nothing local could

The first run of #4882 went 11 green, 2 red. Both failures were mine, and neither was reachable by any
check available in this worktree - they are repo-wide sweeps that need the installed test runner.

### 1. `modelTimestampTypeLies.test.ts` - my models declared a timestamp they do not define

Both models carried `declare created_at: Date` and `declare updated_at: Date` while `init()` ran with
`timestamps: true, underscored: true`. Under that option Sequelize manages the attributes as `createdAt` /
`updatedAt` and maps them to the snake_case columns, so `declare created_at` is a **type-only declaration with
no runtime property behind it**: `tsc` types the read as a `Date` and the value is `undefined`.

This is not a style point. The same lie was found in production in `Project.ts` on 2026-10-17, where a guard
reading `project.created_at` silently refused all 62 legacy student projects. A unit test had covered that
branch and passed, because its fixture was built from the declaration rather than from a real instance.

**Fix: removed the declarations from both the interface and the class**, with a comment saying why, rather than
adding the models to the test's `GRANDFATHERED` list - that list is frozen debt and the test states plainly
that nothing new may join it. Verified by applying the guard's own rule (`declare <field>:` present and
`<field>: {` absent) to both files: clean. DDL/model parity is unaffected, because `modelColumnNames` resolves
an attribute through its `field`, so `createdAt` still answers for the `created_at` column.

### 2. `scanTimers.test.ts` - the committed timer scan records line numbers in `server.ts`

`backend/src/data/platformOperations/timerScan.ts` is a generated record of every scheduled-timer call site,
by file AND line. My registration added 1 import line at 129 and 11 lines at 3863, which moved all 11 recorded
`server.ts` crons down by exactly 12.

Regenerating it properly needs `npx ts-node backend/src/scripts/scanUntrackedTimers.ts`, and the scanner
imports the TypeScript compiler API, so it cannot run here. **Instead of guessing, I used the scanner's own
output**: the CI failure prints the freshly scanned values, and I shifted the artifact to match them. Ten of
the eleven matched directly. The eleventh looked at first like a discrepancy and is not: the uniform +12 maps
the old `4091` onto the old `4103`, so jest's diff showed `4103` as an unchanged line. The shifted set is
exactly the set CI's scanner produced.

Guarded the edit: asserted no recorded site sits inside the edited region, that exactly 11 sites shifted, that
the file's line count is unchanged, that exactly 11 lines differ, and that the result is still sorted and
duplicate-free (which a sibling assertion in the same suite checks).

**The general lesson, already in the operating notes for crons and now true for any `server.ts` edit:** adding
lines to `server.ts` invalidates a committed artifact that nothing in the diff mentions.
