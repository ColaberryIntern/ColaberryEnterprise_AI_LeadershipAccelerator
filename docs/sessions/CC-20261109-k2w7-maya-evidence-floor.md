# CC-20261109-k2w7 - Maya `sendEmail`: the evidence floor, enforced

**Date:** 2026-12-06
**Branch:** `workstream/maya-evidence-floor`
**Basecamp:** https://app.basecamp.com/3945211/buckets/7463955/todos/10579384689

---

## What happened

Ali asked how long before Maya is ready to send daily. The honest answer turned out to be that
the sending path is already on - `sendEmail` sits in `review`, she composes every day, seven
messages have already gone out on human decisions - and that the only thing standing between
`review` and `live` was a number nobody had set. So I measured the queue, recommended a floor,
and he set one: **20 decisions, at least 5 of them rejections.**

Standing when he set it: **9 decisions, 2 rejections.**

## Why this is code and not a line in a checklist

A number agreed in conversation and written only into a document is a pattern that has already
cost this workstream twice:

- the training voice that was instruction rather than enforcement, and
- `messageValidatorService`, whose own header described a screen that its caller then computed
  and threw away - found two days ago, three defects deep.

So the floor is a frozen constant with a gate behind it, and the gate has tests that fail when
it is moved.

## Where the gate goes, and why that is the whole design

In **`changeState`**, the one function `promoteMayaCapability`, `revertMayaCapability` and
`setMayaCapabilityState` all pass through.

A check on the promote **route** would have looked completely correct and been walked around by
the three-way setter, which can also reach `live` in a single call. That is the same shape as
this week's other defect: the right value computed in the wrong place.

Position inside `changeState` is also load-bearing, and each line of it is a failure mode:

| Placed | Because |
|---|---|
| AFTER the no-op return | a capability already `live` must not be retroactively refused. The console calls this on every save, so the alternative is that the next save is an outage |
| AFTER the compare-and-set | the floor is judged against the state actually stored, not one that has since moved |
| BEFORE the write | a gate that records the change and then complains is not a gate |
| only on a RAISE to `live` | lowering is never gated. Pulling Maya back must never wait on evidence, or on one person |

## The counting trap, which is most of the work

`maya_outbound_approvals` held **802 `withdrawn` rows** on 2026-12-06, from two bulk withdrawals
on 4 and 5 December. A count of "rows that left `pending_approval`" would therefore have cleared
a twenty-decision floor **forty times over on the strength of one bulk click** - the exact
opposite of what the floor measures. `expired` is the same mistake with a clock instead of a
click: nobody decided an expired row, it ran out.

So only `sent` and `rejected` count, and only with `decided_at` set. **Both conditions, not
either:** the status says what happened to the message, `decided_at` says a person is the reason.

The rejection half is the same principle in miniature. Twenty straight approvals prove the queue
delivers; they do not prove review is catching anything, which is the only thing the floor exists
to establish.

## No override, deliberately

An override parameter on an irreversible action is the thing that gets passed in a hurry.
Changing the number is an edit to one line with a pull request behind it, and that is the audit
trail. Ali is the DRI; this does not take the decision away from him, it makes exercising it
visible.

## A regression I introduced and then caught

Adding the standing to `GET /api/admin/maya/capabilities` turned a route that read **one settings
row** into one that also runs **two COUNT queries**. A database hiccup that used to be invisible
there could now 500 the entire capability console - **including the revert control, the one thing
that has to work during an incident.**

Caught by the existing route test, which went red. The standing now degrades on its own to
`null` with a logged warning. It is a display; the gate reads the counts independently in
`changeState` and fails closed if that read fails.

## Changes

| File | What |
|---|---|
| `services/maya/sendEmailEvidenceFloor.ts` | NEW - the frozen floor, the pure `evaluateStanding`, the reader, and the sentence a person reads |
| `services/maya/mayaPromotion.ts` | `EvidenceFloorNotMetError`; the gate in `changeState`; `sendEmailEvidence` as a required dep |
| `routes/admin/mayaCapabilityRoutes.ts` | 409 with both counts instead of a 500; the standing on GET, degrading to `null` |
| `scripts/mayaEvidenceStanding.ts` | NEW - read-only CLI, closes its pool |
| `services/maya/__tests__/sendEmailEvidenceFloor.test.ts` | NEW - 20 tests |
| `services/maya/__tests__/mayaPromotionEvidenceFloor.test.ts` | NEW - 12 tests |
| `routes/admin/__tests__/mayaCapabilityRoutes.access.test.ts` | +6, including the degrade case and a control proving a real error is still a 500 |
| 5 existing promotion harnesses | the new required dep, floor MET, with a comment pointing at the suite that sets it short |
| `docs/maya/MAYA_PROMOTION_CHECKLIST.md` | the decided floor, dated, and that it is enforced rather than remembered |

## Verification

- **32 new tests.** 912 passing across the Maya service area and the capability route, 47 suites,
  0 failures.
- `tsc --noEmit`: exit 0, empty output. **An empty tsc output has read as a false pass in this
  repo before**, so a deliberate type error was planted in the new file to prove the compiler
  reads it: `sendEmailEvidenceFloor.ts(55,14): error TS2322`, exit 2, then restored and the
  control literal confirmed gone.
- Test-file typecheck gate: **399 errors across 140 files, matched exactly, in both directions** -
  the new test files add none.
- The five existing harnesses were given a floor-MET stub rather than being left to inherit a
  default, so no existing suite passes by accident of a permissive default.
- Full CI suite: **3,808 suites passed, 61,901 tests passed.** 6 suites failed, none of them
  touching this change: 5 are the known Windows-only set (`mountLearnerPortalRoutes`,
  `generateReeseBehaviourInventory`, `generateReeseToolInventory`, `morningFiveScheduleDoc`,
  `releaseDocumentCurrency`) and the 6th is a contention flake that **was a different suite in
  each of two runs** (`savedAnswers`, then `explorerKnowledgeRoutes.access`). Both pass in
  isolation, 31 tests, and neither mentions Maya at all.

### Mutation testing

Every mutation breaks one thing this change claims to do. A survivor means the test covering it
does not.

| Mutation | Result |
|---|---|
| M1 - `meetsFloor` uses `||` instead of `&&` (the plausible half-fix) | **CAUGHT**, 4 failed |
| M2 - `withdrawn` added to the counted statuses (the 802-row trap) | **CAUGHT**, 5 failed |
| M3 - the `decided_at IS NOT NULL` condition deleted | **CAUGHT**, 1 failed - *see below* |
| M4 - the gate fires only on the promote path, so the setter walks around it | **CAUGHT**, 2 failed |
| M5 - the gate fires on lowering too | **CAUGHT**, 3 failed |
| M6 - the refusal is recorded but the change goes through anyway | **CAUGHT**, 6 failed |

**M3 SURVIVED THE FIRST RUN, and that is the finding worth keeping.** Deleting
`decided_at: { [Op.not]: null }` from the real query left all 67 tests green, because every one
of them injected `countDecided` and so never reached the query. The module header and the
promotion checklist both claimed that condition was there; nothing proved it. It is the half of
"both conditions, not either" that nothing else covered: the status says what happened to the
message, `decided_at` says a person is the reason. A later path that sets `rejected` without a
decision - a backfill, a cleanup, a system refusal - would have counted as evidence of human
review that never happened, which is exactly what this floor exists to require.

Closed with four tests that mock the model and inspect the query the DEFAULT dependency actually
builds, including a control proving the mock is what answered. M3 is caught now.

M1 and M6 are the two that matter most on a reading of the diff: both would look like a working
gate and ship the same promotion.

## What this does not do

**A met floor is not permission.** Three prerequisites are separate, still stand, and are all
Ali's:

- `GROWTH_JOURNEY_EXECUTION_ENABLED` - **unset in production** as of 2026-12-06. Without it a
  promotion stays shadow regardless of the floor.
- R1 / todo 10455593417 - whether Maya may contact the ad cohort at all. The checklist calls a
  promotion before R1 "a decision taken out of order."
- A week of reviewed `maya_email_ledger` rows. **One row today**, 3 Dec.

Nothing here sends anything, and nothing here can promote anything.

---

## Deployed and production-verified

**2026-12-06.** PR #4753 merged as `d5f64da6e`, confirmed in main by ancestry
(`git merge-base --is-ancestor`) rather than by reading a status field.

### The deploy carried four other sessions' work, and that was not a choice

Five merges landed on main inside five minutes, and each one **cancelled the
previous commit's image build** - the known behaviour, hit three times in a row here.
Main settled at `e73700e88`.

`deploy-prod.sh` refuses any commit that is not exactly `origin/main`
(`ALLOW_DETACHED_HEAD` is a dev-only escape), so deploying #4753 alone would have
meant bypassing a production guard. It was not bypassed. The deploy therefore
shipped #4753 together with #4756, #4752, #4755 and one more, all merged and
CI-green, none of them tested by this session. Backend only; nginx was not rebuilt,
so any frontend half of those PRs is still pending its owner's deploy.

### Pre-deploy checks

- no script processes running inside `accelerator-backend`, so nothing died
  mid-flight. The one `/proc` hit was the checking process itself, which is the known
  self-match and incidentally proves the read worked
- deploy lock free, stack on `728ca1496` beforehand
- `DRY_RUN=1` run first: every host and git guard passed before Docker was touched

### Verified against the running container, not the build

- registry mode, digest `sha256:bb19137b`, stack 0 commits behind `origin/main`
- `EvidenceFloorNotMet` present in `dist/services/maya/mayaPromotion.js`, so the
  **gate** shipped and not merely the constant file
- **the numbers themselves, read out of the running image:**
  `decisions: 20, rejections: 5`
- the `decided_at` condition that the surviving M3 mutation exposed is in the
  shipped query
- **control:** a string that cannot exist reported absent, so the greps above were
  reading the real file rather than passing on an empty result
- container recreated (uptime about a minute), and
  `https://enterprise.colaberry.ai/health` returns 200 with real JSON, which proves
  the backend is answering rather than nginx serving static

### The live standing, from the deployed CLI

```
[ ] decisions   9 of 20   - 11 short
[ ] rejections  2 of 5   - 3 short

NOT MET. A raise of sendEmail to live is refused until both lines are [x].
```

### Nothing was switched on, and nothing was sent

`GROWTH_JOURNEY_EXECUTION_ENABLED` is still unset. The approval queue is identical
to before the deploy: 2 pending, 2 rejected, 7 sent, 802 withdrawn.

Basecamp: comment 10579555727 on todo 10579384689.
