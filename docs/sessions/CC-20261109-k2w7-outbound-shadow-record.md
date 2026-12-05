# CC-20261109-k2w7 - the outbound shadow record (PR 2 of "earn it")

Date: 2026-12-05
Branch: `workstream/outbound-shadow-record`
Session: `CC-20261109-k2w7`

`PROGRESS.md` is sealed; this file is the log.

---

## What was asked

Ali, 2026-12-05: **"go build PR 2"**, following the sequence he chose on 2026-12-04 when asked
how to get to unsupervised sending: **"Earn it: evidence, then shadow, then live."**

PR 1 (#4738, merged `2ffa905`, deployed) answered the copy and brand questions and reported the
automation controls honestly. This is PR 2: the thing the control panel already promises in
`outboundAutomationControls.ts`, verbatim:

> "Nothing reads a threshold yet. Next comes shadow mode, which records what the automation
> WOULD have decided beside what you actually decided. Once that record shows the score predicts
> your own calls, the slider becomes real."

---

## What it does

Every message Maya composes is scored as it enters the approval queue, and that reading is stored
beside the decision a person then makes. A read-only route sweeps candidate thresholds and reports,
for each one, how many messages it would have sent that a person rejected.

Nothing is switched on. `human_approval` is still enforced, the slider is still `not_built`, and
nothing in this change reads a threshold.

### The decision that shaped the whole build: the reading is taken at QUEUE time

`composeConfidence`'s heaviest single input, `agreement` (weight 20 of 100), is `COUNT(*)` over
the approvals table's own decided rows. Score a message *after* Ali decided it and that count
includes his decision on this very message, plus every decision he made in between. The sweep
would then be grading the score on information that did not exist at the moment the score would
have had to fire.

So there is **one hook, in `enqueueOutbound`, and none on the approve / reject / withdraw paths.**
The human half of the record is already on `maya_outbound_approvals` (`status`, `decided_by`,
`decided_at`); copying it into the new table would have been a second audit trail that can drift.
The sweep joins on `approval_id`.

### The sweep is run twice, and the second run is the honest one

Because `agreement` is derived from past human decisions, including it lets the score inherit the
reviewer's base rate rather than say anything about the message in front of him. Every threshold
is therefore also evaluated against a percentage recomposed from the stored inputs with
`agreement` removed. Both are reported; where they disagree, the report says to read the second.

That is why the full `inputs` array is stored as JSONB rather than just the percentage: a reading
cannot be recomposed from a single number.

### The number reported first is not agreement

Agreement is the flattering statistic. The two mistakes do not cost the same:

| mistake | cost |
|---|---|
| held something Ali would have approved | he clicks it himself, as he does today |
| **sent something Ali rejected** | **a real learner got an email nobody approved** |

So `false_auto_approvals` is its own column at every threshold, and any threshold with even one
of them is marked `safe_on_this_evidence: false`.

---

## Files

| File | What |
|---|---|
| `backend/src/db/ensureMayaOutboundShadowSchema.ts` | NEW. `maya_outbound_shadow_scores` DDL, four CHECKs, a FK to the approvals table, `FORBIDDEN_COLUMNS` asserted against `information_schema` |
| `backend/src/models/MayaOutboundShadowScore.ts` | NEW. Typed surface. No `updated_at`: a row that could be rewritten is not a record of what was known then |
| `backend/src/services/maya/outboundShadowRecord.ts` | NEW. The write. Never rejects, capped at 5s, idempotent on `approval_id` |
| `backend/src/services/maya/outboundShadowReview.ts` | NEW. The read. The threshold sweep, both bases, the evidence floor |
| `backend/src/services/maya/outboundConfidence.ts` | Extracted `weightedPercent` so the stored reading and the recomposed one cannot be computed by two drifting copies |
| `backend/src/services/maya/mayaOutboundQueue.ts` | One hook after a successful create, result deliberately unused, guarded with its own `.catch` |
| `backend/src/services/maya/outboundAutomationControls.ts` | The `auto_approve_confidence` copy now names the route and the floor instead of promising shadow mode |
| `backend/src/routes/admin/mayaOutboundRoutes.ts` | `GET /api/admin/maya/outbound-shadow-record`. No PUT |
| `backend/src/server.ts`, `backend/src/models/index.ts` | Boot registration, ordered after the approvals schema |
| `backend/src/db/__tests__/ensureAgentDomainProjectSchema.bootWiring.test.ts` | Registered as the fourteenth throwing-assert schema module |

### Why the model is imported lazily inside the write function

Not a style choice, and it cost 40 test failures to find. `enqueueOutbound` imports the record
module lazily, and a top-level model import runs `Model.init` against the shared sequelize
instance the moment that import resolves. `mayaOutboundQueue.test.ts` stubs the database module,
so `init` found no `define` and the import threw - **inside the enqueue's try block, whose catch
reads any exception as the idempotency-key collision.** An evidence log managed to break the queue
it observes purely by being imported. Nothing is constructed now until a row is actually written,
and a test pins that.

---

## BREAK and HARDEN

| Break | Protection | Test |
|---|---|---|
| score lookup throws | swallowed, reported `failed`, message still queues | `outboundShadowRecord.test.ts` |
| write throws | same | same |
| something that is not an `Error` is thrown | same | same |
| score lookup HANGS | raced against `CAPTURE_TIMEOUT_MS`, reported `timed_out` | same |
| the same compose replayed | `uq_moss_approval_id`, reported `already_recorded`, first reading untouched | same |
| a foreign error class reaching the enqueue's dedupe catch | the call carries its own `.catch` | `outboundShadowCannotDecide.test.ts` |
| a null percentage read as "lowest confidence" | null stored as null; can never clear a threshold | both suites |
| `inputs` stored as a non-array, silently sweeping nothing | `chk_moss_inputs_is_an_array` | schema suite |
| the live table growing `decided_by` | `FORBIDDEN_COLUMNS` checked against `information_schema`, boot fails | schema suite |
| the shadow schema running before the table it references | boot order asserted | schema suite |
| a clean sweep on a lucky 12-message corpus reading as "safe" | the evidence floor overrides a clean rate | review suite |

### Four mutations planted after committing. Three caught, one ESCAPED.

| Mutation | Caught by | Result |
|---|---|---|
| an excluded input counted as zero instead of leaving the denominator | the weighted-mean tests | 2 failures |
| a clean rate overriding the evidence floor | the floor tests | 1 failure |
| the capture rethrowing instead of reporting | the never-rejects block | 4 failures |
| **a null percentage coerced to 0** | **nothing** | **0 failures** |

The fourth is the one worth writing down. `(percent ?? 0) >= threshold` passed all 21 tests in
the sweep's suite, **including the one named "never clears a threshold, not even the lowest one".**
That test was not weak by accident: with the lowest candidate threshold at 50, a null coerced to 0
is behaviourally identical to a null refused, so nothing that iterates `CANDIDATE_THRESHOLDS` can
tell the two apart. What actually held the line was that 0 is not on the grid, which is a fact
about a constant rather than about the rule.

Fixed by extracting the rule as `wouldAutoApprove` and exercising it at a threshold of 0, where a
zero does pass and a null must not, plus `NaN`. The constant is pinned separately. Re-planting the
same mutation on the extracted rule now fails. Commit `67487ffae`.

---

## Verification

| Gate | Result |
|---|---|
| `ensureMayaOutboundShadowSchema.test.ts` | 23 passed (new) |
| `outboundShadowRecord.test.ts` | 18 passed (new) |
| `outboundShadowReview.test.ts` | 23 passed (new) |
| `outboundShadowCannotDecide.test.ts` | 18 passed (new) |
| `src/services/maya` + `src/routes/admin` + shadow schema | 216 suites, 3,528 passed |
| `src/db` + `src/models` | 178 suites, 2,014 passed |
| Backend `tsc --noEmit` | exit 0, zero output |
| `node scripts/checkTestTypecheck.js` | "matched exactly, in both directions" (399 errors / 140 files, the frozen baseline) |
| Full backend CI suite | see the check run on the PR |
| Production | read-only SELECTs only; **no production write made** |

Frontend untouched, so there is no frontend typecheck claim to make.

---

## Measured production state, 2026-12-05 (read-only)

| | |
|---|---|
| `maya_outbound_approvals` rows | 810 |
| decided by a person, ever | **8** (7 sent, 1 rejected) |
| withdrawn | 802 |
| pending | **0** |
| distinct capabilities | 1 (`sendEmail`) |
| `maya_outbound_shadow_scores` | does not exist yet; the deploy creates it |

### Two things this means, stated plainly

1. **The record starts empty and stays empty until Monday 8 Dec.** The queue holds nothing, and
   the cadence gate releases the withdrawn population on 7 and 8 December. The sweep will
   correctly report "nothing to compare" until then. That is the cadence working, not a fault.
2. **None of the 8 decisions made so far will ever have a reading.** A reading can only be taken
   at queue time, and those messages were queued before this code existed. The corpus starts at
   zero on Monday, which is the cost of not having built this first.

---

## Open, and Ali's to decide

- Whether the floor (**100 decisions including 20 rejections**) is the right bar. It is stated in
  the code as an assumption with its reasoning, not as a finding, because nothing in this repo has
  measured it. It is the point at which the question becomes worth asking, not the point at which
  the answer becomes yes.
- A cost worth knowing: the capture adds two `COUNT(*)` queries per composed message, and
  `maya_outbound_approvals` has no index on `capability`. At 810 rows that is nothing. If the table
  reaches six figures, either add `idx_moa_capability` or cache the agreement count per batch.
- Still open from PR 1: whether Refactored.ai gets a journey programme so "Recruiter" has
  somewhere to store, and whether the Colaberry Training role title stays "Enrollment Specialist".
