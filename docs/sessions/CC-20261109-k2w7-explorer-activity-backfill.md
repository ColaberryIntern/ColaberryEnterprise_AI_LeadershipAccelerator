# CC-20261109-k2w7 — Explorer contact activity: a re-push can fill a call field that is empty

- [x] Let a re-push fill an empty call field at an already-stored timestamp
  - Date: 2026-11-30
  - Session: CC-20261109-k2w7
  - What changed: `recordContactActivity()` in `backend/src/services/explorerGrowth/explorerContactActivityService.ts` now runs a second `UPDATE` that fills `last_call_reached`, `last_call_outcome` and `last_call_caller` from the winning row when the stored `last_contacted_at` is exactly equal and the column is NULL, reported as a new `enriched` count on the result and in the route's log line; the winning-row CTE became a shared constant so both statements provably agree which row wins.
  - Verification: `npx jest` on the service and controller suites → **Test Suites: 2 passed, Tests: 53 passed**, 8 of them new. Mutation-checked, each mutation confirmed to have landed in the file first: dropping `COALESCE` on the caller, deleting the equal-timestamp predicate, deleting the must-gain-a-value guard, and dropping `enriched` from the `unchanged` arithmetic each failed exactly the intended test, and the restored file returned to 53 passed with a clean `git diff --stat`. `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` reported **only** a deliberately planted control error, then 0 problems with the control removed. `node scripts/checkTestTypecheck.js` → baseline matched exactly in both directions. `secret-scan.js`, `lint-route-auth.js` and `lint-explorer-copy.js` (plus its self-test) all pass.
  - Notes: reverses a behaviour this service documented as deliberate. See below.

## What triggered it

Kes Delele switched on the three call fields T207 added, then re-sent calls we already held so the new columns would populate. The push answered `11 matched, 0 written, 11 unchanged` and stored nothing.

Checked on production 2026-11-29: all 11 matched profiles exist, and `last_call_reached`, `last_call_outcome` and `last_call_caller` are NULL on every one of them.

## Root cause, which was working as designed

The write is forward-only on `last_contacted_at`: a row is stored only when its timestamp is strictly newer than the one already held. Her rows carried call times we had stored from her earlier sends, so nothing moved, and the three columns travel with the timestamp by design so they did not move either.

The original decision is recorded in the service's own header, and it argued the limit was bounded: new calls would carry the fields from the day each one was switched on, and the seven-day suppression window only reads recent rows anyway.

That argument was wrong in a way the measurement makes plain. A field added today can never reach a call stored yesterday, and the calls stored yesterday are exactly the recent ones the queue reads. "Bounded" turned out to mean "every row that already exists".

## The fix, and what each limit is for

A second `UPDATE`, run after the forward-only one. Four deliberate limits, each closing a way of being wrong:

| Limit | What it prevents |
|---|---|
| Only at an **equal** timestamp | An older incoming row describes a different, earlier call. Its outcome says nothing about the call we hold, so filling from it would be inventing an answer. |
| Only into a **NULL** column, via `COALESCE` | Two statements about one call that disagree are a conflict, not an update. A stored outcome is never flipped by a later push. |
| **Never** `last_contacted_at` | No suppression can move in either direction. The timestamp rule is untouched. |
| Counted as **`enriched`**, not `written` | The original objection to enriching was that it would make `written` mean two things in one response. That objection was right, so `written` still means only "the timestamp moved forward". |

`written`, `enriched` and `unchanged` now sum exactly to the profiles the batch reached, and the three together are what tell the pushes apart: new calls landed, the same calls now carrying a missing field, or a true replay.

## Why running second cannot collide with the write above it

This looked like the risky part and is provable rather than argued.

The forward-only write copies the winning row's values **verbatim** rather than conditionally. On a row it has just moved forward, `p.last_contacted_at = t.ts` is now true, so the backfill does reconsider that row. But every column now equals the incoming row's, so `p.last_call_x IS NULL` holds only where `t.x IS NULL` holds, and the guard requires one column to be NULL **while its incoming value is not**. No clause can be true, so a just-written row is never touched and never double counted.

Every other reached row holds a timestamp that is strictly newer or exactly equal, and only the equal ones qualify, which is precisely the set the forward-only write skipped.

The integration suite pins the case that makes this concrete: a newer call that states nothing still clears the previous outcome to NULL, and the backfill does not refill it, because the incoming values are NULL too.

## Idempotency

NULL to a value is a one-way move. A second identical push finds the columns already set, the guard excludes every row, and the response reports `enriched: 0` with the profile accounted for as `unchanged`. Asserted at both the unit and integration level.

## Tests

Eight new tests. Every SQL assertion is scoped to the clause that carries the property rather than run over the whole statement, following the lesson already recorded above the tie-break test in this suite: a substring search across a long statement will find its string in a JOIN two lines away and survive a mutation that deleted the property entirely.

Two existing tests were changed rather than worked around, and both changes are the gate functioning:

- `v1ContactActivityController.test.ts` pins the exact key set of the response so a new field cannot leak by default. It failed, `enriched` was confirmed to be a count rather than learner data, and it was added to the list.
- The same suite pins the number of mutating statements in the service. It was `['UPDATE']` and is now `['UPDATE', 'UPDATE']`. The count stays pinned rather than being loosened to "no INSERT or DELETE", because the point is that adding a mutating statement here has to be a deliberate act somebody edits a test for.

The integration test that asserted the **old** behaviour (`a re-push of the SAME call does not gain the fields, which is the documented limit`) now asserts the new one and says in the test body what it used to claim and why that changed.

## What this does not change

Nobody's suppression. The timestamp rule, the future-timestamp refusal, the forward-only guarantee and the "newer call that states nothing clears the old values" behaviour are all exactly as they were. Only empty columns at an already-stored timestamp are affected.

## Still open after this

- Kes holds her automatic morning push in the old format until this is deployed, and has to be told when it is.
- Her per-channel pause rule, which she settled: pause our email only when `reached` is true and the caller is Rose or Taiwo, never for no-answers, voicemails or `cora_ai` calls. Not in this change.
- Nothing reads the three call fields yet, so a logged call still changes nothing downstream.
