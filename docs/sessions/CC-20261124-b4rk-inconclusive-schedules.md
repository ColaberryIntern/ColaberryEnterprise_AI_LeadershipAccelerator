# Session CC-20261124-b4rk, the 23 inconclusive schedules

Working the schedules the 2026-12-07 zombie pass deliberately refused to touch.

Basecamp: C10.10, todo 10461566560 on list 10379236013 ("Ali Personal", bucket 7463955).

- [x] Resolve all 23 inconclusive legacy schedules, and fix the two scoping errors they exposed
  - Date: 2026-12-08
  - Session: CC-20261124-b4rk
  - What changed: `ReverseNSF` and `RefundSettled` are now classified instead of landing in
    `otherCount`; `appOriginatedScheduleIds()` reads a second table so a cancelled membership
    is still recognized as ours; a new `appOriginatedPaymentIds()` applies the other half of
    the scope-by-origin rule; the audit excludes app-recorded charges by payment id as well as
    by schedule; `legacy_da` moves $11,507 to $11,025/mo. Six more schedules suspended in
    production.
  - Verification: 96 tests green across five suites, 7 of them new, and four mutants killed
    with a clean control. Backend `tsc --noEmit` clean on the changed files, with a planted
    control error proving tsc was reading them (9 pre-existing `maxmind` /
    `@anthropic-ai/sdk` errors are from a pruned local `node_modules`). Both SQL changes run
    read-only against production before shipping. Production effect confirmed by an
    independent read pass of each schedule's live `ScheduleStatus`.
  - Notes: customer schedule ids and the per-schedule ledger are on the Basecamp ticket, not
    in this file. This repository is public.

## What the 23 actually were

Every one was read charge by charge against the processor, and its live `ScheduleStatus`
read too, rather than re-graded from the same aggregates that had already failed to decide.

| disposition | count | what it means |
|---|---|---|
| already Suspended at PaySimple | 14 | needed nothing; rule 5 was literally right |
| already Expired | 1 | needed nothing |
| still Active, never collected | 5 | zombies once `ReverseNSF` is read correctly; suspended |
| still Active, collected before the window | 1 | suspended, flagged by name below |
| still Active, too new inside the window | 2 | left for the retention decision |

Two of the 23 were not legacy at all. 4511909 and 4511911 bill $199, the current
month-to-month membership price, and sit in the contiguous block our own app minted. They
were graded as legacy because the origin rule could not see them. Both had collected
nothing and both were already Suspended, so nothing was done to them - but had the failure
threshold been two instead of three, that pass would have suspended two members' schedules
on the strength of a scoping bug. The strictness paid for itself before it was ever tested.

## The first error: a failure status nobody had read

`ReverseNSF` is the largest single failure status on the merchant account: **191 charges
worth $55,290** over the sweep, roughly a third as many dollars as every other failure
combined. It is a bank draft reversed for insufficient funds - a bounce.

It was in none of the status sets, so it counted as "pending or unrecognized" and
**blocked** the zombie verdict. That is why 9 of the 23 were spared. The account's own
history settles what it means: schedule 3247540 reports the same monthly $250 bounce as
`Returned` through February and as `ReverseNSF` from March onward, and four schedules carry
nothing but `ReverseNSF` for thirteen and fourteen consecutive months with no collection
anywhere between them.

`RefundSettled` (22 charges, $5,983) joined the returned set on the same read.

An unrecognized status still blocks a verdict, and a test now pins that, because the
lesson is not that unknown statuses are safe to assume about.

## The second error: our own app hides its own schedules

`appOriginatedScheduleIds()` read one column, `subscriptions.paysimple_schedule_id`.
`subscriptionScheduleService.ts` NULLs that column immediately after our app suspends a
schedule - deliberately, so our book never points at a schedule the gateway has stopped.

The consequence is that **every membership we ever cancelled dropped out of the app set and
was scored as part of the legacy book.** The query returned 9 ids where 14 were provably
ours. The five it could not see had collected $1,444, all of it inside the three-month
window behind the revenue line, putting $481/mo of membership cash on the legacy line -
the exact double-count the module was written to prevent.

Nothing failed. The query was valid, the result was non-empty, and the number it produced
was plausible. The scope was wrong, and scope fails silently.

`paysimple_charges` is the second source: its `enrollment_id` is NOT NULL, so a row exists
only for a charge our app tied to a member, and it keeps `schedule_id` afterwards.

### Why the second source is filtered, and not trusted wholesale

A charge row proves our app linked **one charge**, not that it created the schedule, and
the difference is not hypothetical. Schedule 3988812 bills $250 monthly - the legacy DA
price - collected six times, and had exactly one of those six linked, through an enrollment
payment. Claiming it would have moved a legacy customer's whole schedule into the
membership column and understated the legacy book instead of overstating it.

So the schedule set takes only charges linked through a subscription row, which is our
app's own standing billing record. 3988812 is correctly not claimed. Its single
app-recorded payment is still ours, and is excluded by payment id through the new
`appOriginatedPaymentIds()` - one charge removed instead of a whole schedule. Both halves
of the scope-by-origin rule, applied to the thing each one actually proves.

## What the numbers became

Measured read-only at the processor, 2026-12-08, twelve complete months to 30 November:

| window | 2026-12-07 read | corrected |
|---|---|---|
| 12-month average | $12,211/mo | $12,091/mo |
| 6-month | $11,752/mo | $11,512/mo |
| **3-month (the committed figure)** | **$11,507/mo** | **$11,025/mo** |
| November alone | $10,592/mo | $10,592/mo |

The book is 138 schedules billed against 72 that collect anything.

### The realization rate moved, and not comfortably

The 2026-12-07 read put realization at 44.9% and called the 46.3% constant in
`renewalExposure.ts` corroborated. That read did not recognize `ReverseNSF`, so it counted
$45,855 of bounced drafts as neither collected nor failed. Re-measured correctly:
**$145,090 collected of $372,131 attempted, which is 39.0%**, and 55.4% of individual
charges fail.

So every realization-adjusted figure that module produces reads roughly 19% high. The
constant was deliberately **not** changed: it belongs to `turnaroundData.js`, it is measured
on a different basis, and moving a reported exposure number is a decision with an owner
rather than a side effect of a billing cleanup. The module header now says so plainly and
tells the reader to treat that column as an upper bound.

## What was done in production

Six schedules suspended, bringing the total to 48 across the two days. That stops about
$11,900/month of failed retries and changes the revenue line by nothing, because they were
collecting nothing.

Five had never collected a cent across six to fourteen consecutive bounces. The sixth,
**4223914**, is the one worth naming: it collected three times, last on 2026-03-17, then
bounced eight months straight. The six-month window cannot see those payments, so the rule
graded it a zombie on its own terms. It was suspended anyway, for a reason the rule does
not know about - every failed bank draft can cost that person an NSF fee - and it is
recorded here rather than buried in a count of 48, because it is the only one of the six
whose customer has ever paid us.

Two Active schedules were left alone: 4335644 and 4337967. Both collected earlier in the
year, both are now failing monthly, and both were spared by the age test. That is a
retention question, and it belongs to C6.11.

## What is still not known

- A schedule our app created that never collected, and whose subscription was then
  cancelled, leaves no charge row and no schedule id. It is unprovable from our data.
  4511909 and 4511911 are the two known cases, found only by their position in the minted
  block. Deliberately not patched by guessing at an id range: the range is a coincidence of
  when the app started writing schedules, not a fact about ownership, and a rule that
  guesses is the rule that once marked 46 people paid against 1 real membership.
- The 120-day age test reads first activity **within the window**, so a long-standing
  schedule that only recently began failing looks new and is spared. 4335644 and 4337967
  are both spared for that technically wrong reason and the right outcome. Left as is: it
  errs toward not suspending.
- 17 schedules remain inconclusive. They are a smaller and better-understood set than the
  23 - mostly already stopped, or too recent to judge - not a backlog of the same problem.
