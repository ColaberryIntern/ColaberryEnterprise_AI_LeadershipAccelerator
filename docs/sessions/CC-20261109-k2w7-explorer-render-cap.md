# CC-20261109-k2w7 — Explorer render: the generation cap

**Date:** 2026-12-05
**Session:** CC-20261109-k2w7
**Branch:** `workstream/explorer-render-cap`
**Decision:** Ali, 2026-12-05, asked and answered: raise the cap to cover all ~1,000 eligible.

---

## The cap had stopped being a guard and become a throttle

`DEFAULT_MAX_GENERATIONS` was 200, and its docblock said *"there are ~153 Explorers, so a
normal night is well under this."*

Measured on production 2026-12-04: `explorer_journey_decisions` held **1,356 rows for a
single `decision_date`**, of which **997 were eligible to draft** (342 `WAIT`, 17 already
drafted). The cap was not sitting unused above a small night. It was cutting a 997-row
night down to 200.

The stale sentence is the whole reason this went unnoticed. The number and the prose
explaining it disagreed with reality, and nothing failed when they did.

## Why it had never bitten

The nightly had never run at full scale. **0 of the 92 drafts that existed were written in
the 07:20 UTC cron window** — every one came from a human in the admin UI or the operator
script. `draftRenderEnabled` went on 2026-12-04.

## Then it ran, and the prediction held exactly

The 2026-12-05 run fired at **08:36–08:44 UTC** (the sequence starts 07:20; recompute took
~75 minutes first).

| | |
|---|---|
| Decisions for the date | 1,381 |
| Actionable | 1,006 |
| **Generations** | **200 — exactly the cap** |
| Drafted / rejected | 161 / 39 |
| **Left undone, reported `cap_reached`** | **806** |

It also answered a question I could otherwise only have guessed at: **200 calls took 8
minutes**, about 2.4s each. So 1,006 calls take roughly 40 minutes, finishing near 09:16
UTC — comfortably inside the 06:00–10:59 UTC quiet deploy band that
`explorerNightlySequence.ts` was moved to. Raising the cap is safe on timing, not only on
cost.

## Truncation was not harmless either

`loadDecisionsForDate` orders by `created_at ASC`, and the Governor writes each night's rows
in a broadly stable order, so the first 200 skewed toward the same people:

| Consecutive nights | Same people drafted |
|---|---|
| 12-04 vs 12-03 | 40% |
| 12-03 vs 12-02 | 54% |
| 12-02 vs 12-01 | 51% |
| **Control: `random()` ordering** | **22%** |

Roughly 2x the repetition of chance. Coverage did rotate — 464 of 1,014 distinct people
across four nights — so reaching everyone took about two weeks rather than the five nights
200-a-night would otherwise give. With the cap above the population this stops mattering,
which is why the ordering was left alone rather than changed in the same PR.

## The change

`DEFAULT_MAX_GENERATIONS`: **200 → 2000**.

**2000 rather than 1000**, which is what "cover all ~1,000" would literally suggest:
eligible rows grew 1,303 → 1,356 over the four days to 12-04, about +13/day. A cap of 1000
would already sit below the 997 it is meant to cover and would bind again within days. 2000
leaves roughly two months of headroom.

**The ceiling is not removed.** An uncapped nightly that calls a paid API once per row is a
cost incident waiting for its trigger. `cap_reached: true` in the completion log remains the
signal to revisit the number.

Also updated the `agentRegistrySeed` description, which advertised "Capped at 200 model
calls per run" — the surface somebody reads in Admin > Agents to judge whether a job is
behaving.

## The first test this cap has ever had

12 cases in `__tests__/draftRenderCap.test.ts`, in two halves.

**The mechanism, behaviourally** (collaborators mocked, since importing for real pulls in
the database and half the service graph):

- stops generating at the cap and reports the remainder as `cap_reached`
- every decision still comes back with an outcome, so a truncated run is readable rather
  than looking like a clean one
- a **rejected** draft charges the cap, because the model call still happened and still cost
  money
- a **free skip does not** charge it. This is the invariant that matters most: production
  held 342 `WAIT` rows against 997 draftable ones, and if skips charged the cap a night
  whose early rows were all `WAIT` would exhaust the budget before reaching real work
- a control proving nothing truncates when the cap has headroom
- a dry run generates nothing whatever the cap says

**The number and the prose**, source-level, matching the house pattern in
`governorCron.test.ts`: the constant clears the measured 1,356-row population, the docblock
states the measured figures rather than the stale ~153 claim, enforcement is still present
rather than merely declared, and the registry description agrees with the constant.

### Mutation-tested, because a test that passes with the thing broken proves nothing

| Mutation | Result |
|---|---|
| Cap reverted to 200 | 2 tests fail |
| Enforcement disabled (`if (false && ...)`) | 2 tests fail |
| A free skip charges the cap | 1 test fails |
| Restored | 12 pass |

One test of mine failed honestly on the first run and was wrong, not the code: I asserted
the stale `~153` sentence was absent, but my own new docblock *quotes* it while explaining
that it was stale. Asserting a plain absence would have failed on the comment that fixes the
problem. Replaced with the positive property — the docblock must state the measured figures.

## Verification

| Check | Result |
|---|---|
| Cap suite | **12 pass** |
| Backend `tsc --noEmit` | **0 errors** |
| Test-file typecheck gate | **passes**, baseline matched exactly in both directions (new file contributes 0 errors) |
| Full backend unit suite | 3,749 suites / 60,913 tests pass; **5 suites fail** |

The 5 failures are the same known local-only suites — `mountLearnerPortalRoutes`,
`generateReeseBehaviourInventory`, `generateReeseToolInventory`, `morningFiveScheduleDoc`,
`releaseDocumentCurrency`. Proven pre-existing earlier today by re-running them at the base
commit, and CI's own Backend unit tests job passes them on the same command, so they do not
reproduce on Linux.

## What this does not do

- It does not retroactively draft the 806 decisions this morning's run skipped. The raise
  applies from the next run onward.
- It does not change the `created_at` ordering. With the cap above the population nothing is
  truncated, so the ordering bias has nothing to act on — but it returns the moment
  `cap_reached` appears again.
- It does not touch what sends. These drafts land as `explorer_draft`, and the sender claims
  only `status = 'pending'`.

## Noted for later, not in scope

The largest single rejection cause in the run was **18x "Explorer subject uses a
colon-separated label"** — a style rule rather than a truth problem, and a bigger share of
refusals than the progress-claim guard's 14. Worth its own look.
