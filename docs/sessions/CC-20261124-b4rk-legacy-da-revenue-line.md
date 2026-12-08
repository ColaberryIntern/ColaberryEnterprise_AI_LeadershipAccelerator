# Session CC-20261124-b4rk, legacy DA revenue line

The largest number on the Revenue Room was 18% high, and nothing would have caught it.

Basecamp: C10.10, todo 10461566560 on list 10379236013 ("Ali Personal", bucket 7463955).

- [x] Correct the legacy DA revenue line to the measured figure, and pin it
  - Date: 2026-12-07
  - Session: CC-20261124-b4rk
  - What changed: `legacy_da` in `costInputsSeed.ts` from $13,877/mo to the measured
    $11,507/mo, with the method, the trend and the schedule decomposition in its note;
    the same stale figure corrected in `renewalExposure.ts`, whose header explains why
    that module exists; and a new test file pinning the measured figures.
  - Verification: 8 new tests; `revenueRoom` 18 suites / 370 tests green;
    `renewalExposure` 22 tests green; 3 mutants run against a clean control and all 3
    killed; no em-dashes added.
  - Notes: not deployed. Revenue lines have no DB override table, so this takes effect as
    soon as it ships. See below.

## The measurement

Read-only against PaySimple on 2026-12-07, scoped by origin to standing schedules our app
did not create (`paysimpleScheduleAudit.ts --scope legacy`, shipped in the companion
change).

| window | collected / mo |
|---|---|
| 12 complete months to 30 Nov 2026 | $12,211 |
| last 6 months | $11,752 |
| **last 3 months (the line)** | **$11,507** |
| November 2026 alone | $10,592 |

Twelve-month total collected: $146,534.18 against $326,276 attempted.

## Why the three-month figure

The book declines about 1% a month, so a long average systematically overstates a shrinking
line: the 12-month average reads 6% high against today. This number exists to inform a
decision about whether to sunset the program, which is the worst possible place for a
figure that flatters the status quo. The line carries three months; the note carries all
four so the choice is visible and anyone can take a different one.

## Two things the old number hid

**143 schedules were being billed, but only 77 ever collected.** The old note's "124 live
schedules" counted what the gateway was charging, not who was paying. That matters directly
for C6.11: a retention offer sized against 143 people overstates the addressable book by
about 1.9x.

**43 of them had collected nothing in six months while failing $64,500.** 42 were suspended
the same day. That stops roughly $10,500/mo of failed retries and changes this line by
nothing, because they were realizing nothing. The note says so explicitly, so nobody
reconciling next month goes hunting for money that was never arriving.

## Scope was the whole difficulty

The merchant account is shared. An account-wide sweep gives $17,657/mo, which includes
current membership and ISA payments the panel already counts on their own lines, plus
one-off charges that are not a subscription book at all. Using that figure would double
count by roughly $6,000 a month.

An earlier pass this session scoped the book by amount distribution and got $12,033. Close,
but the method is weak, and this codebase already has a better rule: scope by origin. Our
`subscriptions` table records nine PaySimple schedules; everything else on the account is
legacy. `appOriginatedSchedules.ts` states why it can never be amount or email, citing the
dry run in `docs/PAYSIMPLE_PAYMENT_SYNC.md` that matched on email and would have marked 46
people paid against 1 real membership.

The two methods landing within 4.5% of each other is the reassuring part. The origin-scoped
one is the one that ships.

## Realization, corroborated rather than replaced

`renewalExposure.ts` assumes 46.3% of billed dollars clear, sourced to
`scripts/artifacts/tickets/turnaroundData.js`. This measurement puts it at 44.9% over the
twelve complete months ($146,534 of $326,276). So the existing assumption holds and is, if
anything, slightly generous. It was left in place with the newer figure noted beside it,
rather than churned.

## Why there is a new test file

**Nothing failed when this number went stale, and nothing failed when I corrected it.** A
figure feeding a funding conversation could drift for months with no signal at all. That is
the real defect, and it is not fixed by getting today's number right.

So the measured figures are pinned, and the next change has to break a test first and
arrive with a new measurement behind it. Three mutants against a clean control:

| mutation | result |
|---|---|
| revert the figure to $13,877 | killed |
| strip the measurement date from the note | killed |
| blank a revenue line's note | killed |

`SEED_PEOPLE` is deliberately not asserted anywhere in that file. It holds individual
compensation and this repository is public, so no test there reads or restates a pay figure.

## What ships when this deploys

Revenue lines have **no** DB override table. `ensureCostPanelSchema.ts` creates
`cost_panel_people` and `cost_panel_assumptions` only, and `costPanelService` reads
`SEED_REVENUE` directly. So unlike the people and assumption rows, there is no
hand-adjusted value to preserve: the panel shows $11,507 as soon as this ships. That is the
intended effect, and it is worth knowing before the deploy rather than after.
