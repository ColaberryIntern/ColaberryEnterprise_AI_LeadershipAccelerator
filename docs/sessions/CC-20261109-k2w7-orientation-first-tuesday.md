# CC-20261109-k2w7 — Orientation is the first Tuesday, not the first Monday

- [x] Correct the orientation weekday in the code, the directive it cites, and the public landing copy
  - Date: 2026-12-01
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/batch/batchOrientation.ts` gains `ORIENTATION_WEEKDAY = 2` and walks to it instead of hardcoding `1`; `directives/run-monthly-enrollment-batches.md` corrected in four places; `frontend/src/pages/AIArchitectLandingPage.tsx` prose changed from "first Monday of the following month" to "first Tuesday"; `backend/src/services/cohortBatchMonth.ts` docblock example; Monday assertions replaced in `batchOrientation.test.ts` and `paidMemberWelcomeService.test.ts`, plus three new tests that assert the rule rather than remembered dates.
  - Verification: `npx jest` on the 10 affected suites → **Test Suites: 10 passed, Tests: 172 passed**. **Mutation-tested**: setting `ORIENTATION_WEEKDAY` back to `1` fails **21** tests across the two primary suites, with a green control run before and after and `git status --short` empty at the end. Backend `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` reported 0 problems, and that clean run was proved real by a planted control error that produced `TS2322` and exit 2. Frontend typecheck, frontend build and test-file typecheck **passed in CI** on PR #4603.
  - Notes: frontend typecheck was NOT run locally. The worktree has no frontend `node_modules` and `npm install` in a worktree prunes the main install, so CI is the gate for that file. PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4603 · Basecamp RND-3: https://app.basecamp.com/3945211/buckets/7463955/todos/10562421134

## The rule, and why the code disagreed with it

Orientation is the **first Tuesday** of the month after the batch whose enrollment window just closed. Ali set that on 2026-11-17, replacing the first Monday, and restated it on 2026-12-01.

Tuesday is load-bearing rather than arbitrary. It is the only weekday that collides with neither the Monday live sessions nor the 1st/3rd Thursday Open Houses, so the convention cannot produce a clash in any month.

The code never followed. A note from 2026-11-17 recorded that the PR implementing `batchOrientation.ts` "must be revised to Tuesday before merge". It was not, and the module shipped computing the first Monday, with its tests locking Monday in and the directive it cites stating Monday in five places.

## Nothing wrong ever reached a member, and that was measured

This is the part worth keeping, because the instinct was to treat it as an incident.

Of **47,768** sent emails in production on 2026-12-01:

| phrase | sent emails containing it |
|---|---|
| "December 7" / "Dec 7" (the Monday answer for the November batch) | **0** |
| "January 4" / "Jan 4" (the Monday answer for the December batch) | **0** |
| "December 1" (the correct Tuesday for the November batch) | **293** |

So the Monday module had never printed an orientation date to anyone. It was latent because the paid-member welcome had not yet fired for a batch whose orientation this module computes. The real consumer is `paidMemberWelcomeService.ts`, a live send path, so the next payer into the December batch would have been told Monday 4 January.

Severity came from reading the artifact, not from the shape of the defect. A module on a live send path computing the wrong day looks like an emergency until you count what it actually sent.

## The production rows were corrected the same day

Authorized by Ali, in a separate read-verified DB change before the code fix:

| batch | was | now |
|---|---|---|
| 2026-12 | 2027-01-04 Mon | **2027-01-05 Tue** |
| 2027-01 | 2027-02-01 Mon | **2027-02-02 Tue** |
| 2027-02 | 2027-03-01 Mon | **2027-03-02 Tue** |
| 2027-03 | 2027-04-05 Mon | **2027-04-06 Tue** |

On `start_date` and `settings_json.orientation.date`/`day`. `settings_json.monthly_class.day` was deliberately **left on Monday**: that is the combined monthly class the batch joins after orientation, and Monday is correct for it. November already stored 2026-12-01 and has no `orientation` block at all, so it had been matching on `start_date` alone.

Three things made that write safe:

- the target dates were **computed from `batch_month` inside the UPDATE**, never typed, so the four rows cannot disagree with the rule;
- the statement **self-aborts** unless exactly 4 rows change and every one lands on a first Tuesday, and that abort was **proved to fire with a control run** against a non-existent month before real data was touched;
- re-running is a **no-op**.

The timing was exact rather than lucky. The 17 Nov note predicted "December's is wrong the moment that batch opens", and December's enrollment window opened on 2026-12-01, the day the rows were fixed. November is now `closed` and December `open`, so `getNextCohort()` (which filters `status='open' AND cohort_type='accelerator' AND start_date >= today`) now advertises Tue 5 Jan.

## The module still does not read `start_date`

All five rows and the module now agree, and the column is still never read. That is deliberate and the docblock says so.

The history is the argument. On 2026-11-08 the open November row stored `2026-11-12`, a date already in the past, and four of the five rows have since been rewritten by hand twice. A stored date is a value somebody can mistype; the convention is a rule. Deriving it means no email can tell a paying member their orientation already happened, whatever the row says.

So the test that compares the two is a **check ON the data, not a dependency**. Its fixture of measured production state moved from "four agree, November is the defect" to "all five agree".

## The landing page contradicted itself

`AIArchitectLandingPage.tsx` prints the orientation date straight from `nextCohort.start_date`. Once the data was corrected that line read **January 5**, directly above prose saying orientation is the "first Monday of the following month".

Worth noting as a pattern: fixing the data is what made this visible. The page had been consistent and wrong; for a few minutes it was inconsistent and half right.

## The tests now assert the rule, not five dates

The old suite pinned five remembered dates, which is why flipping the convention broke it in 21 places and why it had nothing to say about a sixth month. Three new tests:

1. every batch orientation is a Tuesday in the month **after** the batch month, across both year boundaries and a leap February;
2. **no orientation ever lands on a Monday** live session — the regression this file exists to prevent;
3. no orientation on the convention can collide with the 1st/3rd-Thursday Open House cadence.

The day is a named constant now because it *is* the convention and has already moved twice (first Monday 5 Nov, a withdrawn Thursday exception 9 Nov, first Tuesday from 17 Nov). Changing one line changes the rule everywhere, which is the point.

## Where the Explorer drafts' "December 1" actually comes from

Recorded because it was investigated as a suspected defect and is not one.

Eleven of fifteen rendered Explorer drafts state December 1. That is **not** the November batch's orientation leaking into prospect copy. The Explorer renderer is forbidden from naming a cohort date at all — `explorerBrainPick.ts` hard rule: "never mention a cohort start date" — and the `COHORT:` prompt line is suppressed for `persona: 'maya_explorer'`. The date comes from the brain content piece's **Events schedule**, which is Eventbrite via CCPP (`publicEventsService.ts`, `FROM EventBrite_Events e WHERE e.Status = 'live'`), and `allowBrainDates` only tolerates a date literally present in that content block.

Three separate things were called defects on this thread before the relevant convention had been read, and all three were wrong. The orientation weekday was the first genuine one, and it only surfaced because Ali stated the rule plainly enough to be tested by computation.

## The PR was blocked by a red check that was never ours, and is now rebased past it

Worth recording because the first read of it was wrong in a way that would have cost a pointless PR.

`Backend unit tests` failed on PR #4603 while nine other checks passed. The failure was real and reproducible from the CI log: two tests in `backend/src/services/admissionsOps/sources/__tests__/freshness.test.ts`, at line 84 and line 99, both `expect(checkRunning()).toBe(false)` receiving `true`. The mechanism is that the suite pinned `const NOW = new Date('2026-12-01T15:00:00Z')` while `freshnessService.checkNow()` reads the **real** clock, so once real time passed 15:00 UTC on 2026-12-01 a second background check started where the test expected none, and the leaked `inFlight` then failed a later test too. Nothing to do with the orientation weekday.

Two things were then established by measurement rather than inference, and the second corrected the first:

- main's own CI failed identically at 15:26 and 15:31 UTC, so the defect predated this branch. True.
- **It was already fixed before any work started here.** Commit `9229cefca` ("SYNAPSE: fix the video links, and fix a test that failed after a set time") replaced the pinned fixture with `const NOW = new Date()` and merged as PR #4602; main's CI went green at 16:20 UTC on the same sha this branch is now based on. The claim that it "will not recover on its own and worsens hourly" was wrong.

So PR #4603 was red only because its base was `c67bbd09`, the last **red** main, taken before #4602 merged. The branch was rebased onto `526f21199` and the previously-failing suite now passes locally alongside both orientation suites (3 suites, 76 tests). No fix of that test was written here, because writing one would have duplicated work another workstream had already shipped.

The useful lesson is narrow: a red required check on a PR is not evidence that the defect is still open. Check whether the base is current before planning a fix, not after.

## Not done here

- **Merge is Ali's click.** The branch is `workstream/orientation-first-tuesday`.
- A merged frontend change is **not live until nginx rebuilds**, so the landing copy stays wrong on production until then.
- RND-3 was filed **after** the first commit, which the Random-list convention says not to do.
