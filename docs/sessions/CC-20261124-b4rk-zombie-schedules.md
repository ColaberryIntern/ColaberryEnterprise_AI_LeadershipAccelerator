# Session CC-20261124-b4rk, zombie schedules

Stopping the standing schedules that collect nothing and are billed anyway.

Basecamp: C10.10, todo 10461566560 on list 10379236013 ("Ali Personal", bucket 7463955).

- [x] Suspend the dead legacy PaySimple schedules, and give the measurement a committed home
  - Date: 2026-12-07
  - Session: CC-20261124-b4rk
  - What changed: two read-only measurement modules with a strict classification rule, a
    read-only audit script, and a write script that suspends only what the audit graded dead
    and only after re-reading the schedule's live state at the gateway. Run against
    production: **42 schedules suspended**, one already expired, none failed, none skipped
    for an unreadable state.
  - Verification: 75 new unit tests across three suites; the full `paysimple` surface 13
    suites / 179 tests green; backend `tsc --noEmit` shows only the 9 pre-existing
    missing-dependency errors (`maxmind`, `@anthropic-ai/sdk`) in files this change does not
    touch, and a planted control error was caught before trusting that; the production effect
    verified by a third independent read pass that found 42 `Suspended`, 1 `Expired`, 0
    `Active`.
  - Notes: customer schedule ids are deliberately NOT in this file. This repository is
    public; the ids and the per-schedule ledger are on the Basecamp ticket.

## What was wrong

Measured read-only against the processor on 2026-12-07, scoped by origin. Of 143 legacy
standing schedules charged over the six complete months to 30 November 2026:

| group | schedules | collected | failed |
|---|---|---|---|
| healthy | 74 | $69,517.58 | $0.00 |
| intermittent | 3 | $997.00 | $598.00 |
| **dead, still billed** | **43** | **$0.00** | **$64,500.00** |
| inconclusive | 23 | $0.00 | $6,756.64 |
| total | 143 | $70,514.58 | $71,854.64 |

43 schedules, 30% of the book, produced 89.8% of every failed dollar. Nobody cancels a schedule
when a customer stops paying, so the gateway re-presented a dead card every month, in some
cases for well over a year.

## Why the rule is strict, and why that mattered

Suspending stops asking a real person for money, so the classification refuses unless all of
these hold: nothing collected in the window; no refund, reversal or void either; at least
three genuine failures; first activity at least 120 days ago; and still being charged within
the last 45 days. Every schedule that fails a test is reported **with the reason** rather than
dropped, because a silent exclusion is indistinguishable from a bug.

That strictness is not theoretical. 68 schedules collected nothing over the window. The rule
spared 25 of them: too few failures to be sure, too young to judge, or already stopped on
their own. Only 43 were acted on.

Two independent checks confirmed the scope before any write:

- None of the 43 is a schedule our own application created. Our `subscriptions` table records
  nine, all in the `4511xxx` range; the dead ones are all lower.
- All 43 bill at a legacy price point (42 at $250, one at $300). No membership price point
  ($149 or $199) appears, so no current member was in the batch.

## Why suspend and not delete

`PUT /v4/recurringpayment/{id}/suspend` is a state change at PaySimple, not a delete. The
schedule and its history stay readable and the state is reversible, so a mistake is
recoverable. `suspendRecurringSchedule` already existed and was already proven in production
on a member deferral in September; this change reuses it rather than inventing a path.

## The guard that earned its place

`RecurringSchedule` in `paysimpleRecurring.ts` is a partial view - the nine fields our code
writes when it creates a schedule, not what the gateway returns when you read one back.
Nothing in the repo recorded which field carries the live state, so `paysimpleScheduleState.ts`
reads the raw object and insists on positive evidence. Anything it cannot read is `unknown`,
and `unknown` is never treated as active.

PaySimple turned out to use `ScheduleStatus`. The guard proved its worth anyway: the last
schedule in the batch came back `ScheduleStatus="Expired"` and was skipped untouched. The
audit had graded it dead on six months of history, and only the live re-read knew it had
already stopped.

## Idempotency, proven rather than asserted

The run was executed in two passes on purpose. The first suspended 5. The second ran over all
43 and reported those same 5 as `SKIP (inactive) - ScheduleStatus="Suspended"` before
suspending the remaining 37. That is one action verifying the other: the writes took, and a
re-run repeats nothing.

A third dry-run pass over all 43 then found 0 to act on. That pass also exposed a real flaw -
the script treated "everything already off" as a failure worth exit 5, when it is in fact the
clean idempotent case. Fixed before commit: exit 5 is now reserved for a state the code could
not read, or an error.

## What this does and does not change

It stops roughly **$10,500 a month of failed charges**. It does not change revenue by a cent:
these schedules were collecting nothing, which is the whole reason they qualified. Anyone
reconciling the Revenue Room's legacy line after this should expect it to be unaffected.

## Still open, and not decided here

- **The 23 inconclusive schedules.** Collecting nothing but sparing the strict tests. They
  need a look, not a bulk action.
- **The 3 intermittent schedules**, and the 22 found in the earlier wider pass: customers
  still paying some of the time. Chasing a card is a retention conversation, which is C6.11.
- **Whether these 42 people hear from us.** Suspending means we stop trying to charge them;
  it sends nothing. Whether a teach-out or retention note should go out is Ali's call on
  C6.11, not a side effect of a billing cleanup.
