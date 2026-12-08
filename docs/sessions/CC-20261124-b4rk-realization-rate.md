# CC-20261124-b4rk - the realization rate moves from 46.3% to 39.0%

**Date:** 2026-12-08
**Ticket:** C10.10 (legacy DA book measurement)
**Decision owner:** Ali, who authorized the change on 2026-12-08 after the measurement was presented.

## Takeaway

The rate that says how much of each billed dollar actually clears was 46.3%. It is 39.0%.
Everything in `turnaroundData.js` that was derived from the old rate was recomputed in the
same change, because those figures are hardcoded products rather than live calculations.

## Why the old rate was wrong, and why it was not a mistake in arithmetic

PaySimple reports a bank draft reversed for insufficient funds as `ReverseNSF`. That string
matched no status set our code knew, so those charges fell into an unread "other" bucket and
never entered the attempted-dollar denominator. The October measurement divided settled
dollars by a denominator that was missing its largest single failure category, so it
flattered itself.

Two independent routes now give the same answer:

| Route | Settled | Attempted | Rate |
|---|---|---|---|
| October window, with `ReverseNSF` dollars added back | $136,777 | $350,431 | 39.0% |
| Twelve complete months to 2026-11-30, measured from scratch 2026-12-08 | $145,090 | $372,131 | 39.0% |

That agreement is **corroboration, not proof**: the `ReverseNSF` dollars were totalled over
the December sweep rather than the October one, so the first row's denominator is an
adjustment, not a re-measurement.

## What changed

**The rate and its provenance** (`scripts/artifacts/tickets/turnaroundData.js`)

- `REALIZATION.rate` 0.463 to 0.390; `settled` and `attempted` replaced with the measured
  figures; `implication` 2.2x to 2.6x.
- New `REALIZATION.supersedes` block carrying the old rate, its own figures, the reason it
  moved, and its source, so the move is auditable from the data file alone.
- New `PROCESSOR_SRC` constant naming the measurement window.

**Everything derived from the rate, recomputed**

Every `realistic` figure in the ISA run-off curve and every `realized` figure in the
live-book decay curve is a hardcoded `nominal x rate`. Changing the rate alone would have
left the file contradicting itself while `assertRealizationIsApplied` still passed, because
that check only asserts realistic < nominal, which holds at any rate below 1.

- `ISA_RUNOFF.realisticRemaining` 3647 to 3072; curve rows 1332 to 1122 and 463 to 390.
- `LIVE_BOOK.realizedMonthly` 13877 to 11689; all eight decay rows rescaled by 0.390/0.463.

**Prose that quoted the superseded book figure**

`turnaroundPlan.js`, `turnaroundTickets.js` and `buildTurnaroundPlan.js` quoted "$13,877 a
month" and "about $13.9k", and described the book as "four times the new business". Those now
read $11,025 and "three times", matching the direct measurement already committed in
`costInputsSeed.ts`. The $13,877 figure was itself `29,972 x 0.463`, a derivation; the
measured book is $11,025.

**Module headers**

`renewalExposure.ts` said the constant had been deliberately left at 46.3% and to treat the
adjusted column as an upper bound. It now records that Ali made the call and the constant
moved, and its overstatement multiple reads 2.6x.
`enrollmentTarget.ts` documents the parameter at 0.390 with the reason it moved.

## Verification

- **New suite** `backend/src/services/__tests__/turnaroundRealization.test.ts`, 14 tests.
  It pins the rate, requires the `supersedes` block, and asserts every derived figure equals
  `nominal x rate`, so a future re-measurement fails until the derivations are recomputed too.
  It lives under `backend/src/services/__tests__/` because `jest.config.ts` sets
  `roots: ['<rootDir>/src']` and a test under `scripts/` is never collected.
- **Existing suites updated, not weakened.** `renewalExposure.test.ts` and
  `enrollmentTarget.test.ts` pinned dollar outputs at the old rate. Those pins moved to the
  recomputed values rather than being loosened.
- `enrollmentTarget | renewalExposure | costInputsSeed | costModel | turnaroundRealization`:
  **112 tests pass, 0 fail.**
- The data file's own self-checks all pass, and the ISA curve now reconciles to its own total.
- `tsc --noEmit`: the same 9 pre-existing errors as before this change (`maxmind`,
  `@anthropic-ai/sdk` missing from the pruned local `node_modules`), none in changed files.
  **A planted control error proved `tsc` does not type-check `__tests__` files at all**, so
  the new suite's type coverage comes from ts-jest, not from `tsc`.
- Full local backend run: 36 suites fail, all in unrelated areas (voice, routes, cape,
  certPrep, delivery), several on the same missing local dependencies. None touch any file in
  this change. CI is the authority.

## Consequence worth naming

A lower realization rate needs MORE members, not fewer. The enrollment target moved from 458
to 544 members on stock, and from 50 to 57 new paid members a month on the median-tenure
churn reading. That is the honest output of the correction, and it is now pinned.

## Not done here

- The schedule counts and nominal amounts in `LIVE_BOOK` are still the 2026-10-21 pull. The
  December read found 138 schedules billing and only 72 collecting. The decay curve is now
  documented as a shape, not a forecast.
- QuickBooks account 4300 reconciliation (C0.7) is still open, so none of this is confirmed
  against the books.
