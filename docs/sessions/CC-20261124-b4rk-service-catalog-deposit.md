# CC-20261124-b4rk — the service catalog can hold a deposit and a per-person price

- Date: 2026-12-11
- Session: CC-20261124-b4rk
- Branch: `workstream/service-catalog-deposit` (off `origin/main` @ `8f6b4c02b`)
- Approved by Ali on 2026-12-11. A schema change is escalate-tier under CLAUDE.md's Autonomy
  Model, so this was not started until he said so.

## Why

Ali locked a six-offer price catalog on 2026-12-11. When I went to enter it, **three of the
six could not be stored at all**:

| Offer | Shape | Why it would not fit |
|---|---|---|
| System build | a one-time deposit, then a monthly retainer | No deposit column. Storing only the monthly means a proposal quotes the retainer and silently omits a five-figure charge. |
| Application build | a larger deposit, then a larger monthly retainer | Same. |
| Build With Us cohort | sold per head, over six months | `price_unit` allowed only `project`, `month`, `hour`. Filed as a project price, a twenty-person cohort under-quotes by **twenty times**. |

This matters more than a missing field usually would, because
`backend/src/services/marketplace/draftProposalCheck.ts` **enforces catalog-only pricing**:
any amount a drafted proposal states that is not in the catalog is replaced with
`[PRICE: Ali to set]` or flagged as a violation. A catalog that cannot express the offer does
not merely omit it — it makes the accurate description of the offer unquotable.

## What changed

**Storage**
- `ensureServiceOfferingSchema.ts` — `ADD COLUMN IF NOT EXISTS deposit_usd NUMERIC(12,2)`.
  Additive, nullable, no default, idempotent — the same shape as the five MK1.1 columns.
  `price_unit` is plain `TEXT` with no `CHECK` constraint, so widening the allowed units to
  include `person` needed no DDL at all.
- `models/ServiceOffering.ts` — the matching attribute. A test asserts DDL↔model parity, so
  this is not optional.

**Contract**
- `serviceOfferingPricing.ts` — `PRICE_UNITS` gains `person`; `deposit` added to the pricing
  shape, the stored columns, `pricingFromRow`, `mergePricing` (with the same amount check as
  the bounds) and `touchesPricing`.
- `factoryServiceSchemas.ts` — `deposit` on the Zod body, same `money` shape as the bounds.

**Reading and quoting**
- `marketplaceBriefData.ts` — `deposit_usd` added to the one explicit column list in the read
  path.
- `marketplaceBrief.ts` — `priceRange()` renders `"<retainer> per month after <deposit> down"`. The
  deposit rides on the same string as the price because every caller renders only that one
  value; a separate field would have to be remembered in each of them.
- `draftProposalCheck.ts` — `catalogPrices()` includes the deposit. Without this, a draft that
  **correctly** stated the deposit had that figure stripped and the sentence flagged.
- `draftProposalRender.ts` — tells the model the deposit is *on top of* the recurring price.

**Entry**
- `ServiceFormModal.tsx` — a "Deposit, once" field with help text, and `Person` in the unit
  select. `serviceCatalogApi.ts` — the type and both interfaces.

## A real bug found by sweeping rather than by assuming

`factoryServiceRoutes.ts` **enumerates** the pricing fields on `POST` while `PATCH` spreads
the parsed body. So a field added to the Zod schema reaches patch and is **silently dropped on
create**. `deposit` would have been lost on every new service. Fixed, the asymmetry is now
written down in the file, and `factoryRoutes.test.ts` asserts the create path carries it.

## Verification

| Gate | Result |
|---|---|
| Unit lists agree across all four declarations (backend `PRICE_UNITS`, frontend type, form `<select>`, brief wording map) | **pass** — checked mechanically, not by eye |
| All eight deposit surfaces wired (DDL, model, Zod, create route, merge, read SELECT, quoting allow-set, form keys) | **8/8** |
| `tsc --noEmit`, jest | **run by CI on the PR.** This worktree has no `node_modules`, and `npm install` inside a worktree prunes the main checkout's, so CI is the authoritative gate. Not claimed as passing until it reports. |

Tests added or updated: `serviceOfferingPricing.test.ts` (8 new cases — round trip, deposit
alone, deposit larger than the price, clearing, untouched by an unrelated patch, the person
unit accepted and an unknown one still rejected, idempotency), `draftProposalCheck.test.ts`
(3 — a deposit survives in a milestone and the letter, the prompt wording, and an unrelated
amount is still a violation), `marketplaceBrief.test.ts` (wording for deposit and per person),
`ensureServiceOfferingSchema.test.ts` (exhaustive column list now six),
`factoryRoutes.test.ts` (create carries the deposit),
`ServiceFormModal.pricing.test.tsx` (field, unit options, validation, round trip).

Several existing assertions enumerated exactly five pricing fields and **broke on purpose**.
They were updated in the same diff, as CLAUDE.md's Contract Enforcement Layer requires.

## Not done, deliberately

- **No price was entered.** This makes the catalog *able* to hold the offers; entering them is
  a person's job in the admin page, and `serviceOfferingPricing.ts` is explicit that real
  prices live only in the database because this repo is public.
- **The allow-set is still global per brief, not per service.** Once a figure is on any matched
  service it may appear on any line. That is now written down in `catalogPrices()` rather than
  changed, because narrowing it is a behavior change nobody asked for.
- **No deposit/recurring pairing rule.** A one-off project legitimately has a deposit and no
  retainer, so that pairing is a business judgment, not a data error.
