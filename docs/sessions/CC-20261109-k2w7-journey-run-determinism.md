# CC-20261109-k2w7 — Journey run: order the pool, verify the field per sub-account

- [x] Order the journey target pool and make the canary per sub-account
  - Date: 2026-11-30
  - Session: CC-20261109-k2w7
  - What changed: `BASE_SQL` in `backend/src/services/explorerGrowth/journeySummary/journeySummaryData.ts` now ends `ORDER BY p.lead_id, p.enrollment_id`; `resolveWriteTarget` returns `accountKey`; `runJourneySummarySync` keys its canary on `accountKey:field` in a Set instead of a single boolean, memoises the resolution per lead source, and names the sub-account in both the verified and aborted log lines.
  - Verification: `npx jest` on the four journey-summary suites → **Test Suites: 4 passed, Tests: 39 passed**, including a new `journeySummaryData.test.ts` and four new runner tests. **Five mutations, each killed**, with a green control run before and after and `git status --porcelain` empty at the end: removing the `ORDER BY` failed 2 tests, making the order partial failed 1, keying the canary on the field alone failed 3, reverting to one canary per run failed 3, and dropping the memoisation failed 1. `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` reported **only** a planted control error, then 0 problems. `node scripts/checkTestTypecheck.js` → baseline matched exactly in both directions. `secret-scan.js`, `lint-route-auth.js`, `lint-explorer-copy.js` pass.
  - Notes: these two defects were coupled, and together they decided whether the first production run wrote about 905 cards or zero. See below.

## Why these two are one change

They look unrelated and are not. The run verifies the **first** contact it writes and aborts the whole pass if the value did not persist. With no `ORDER BY`, which lead came out first was whatever Postgres felt like returning. So the ordering defect was harmless in isolation and load-bearing in combination: on 2026-11-29 the pool held 73 leads routed to a sub-account with no journey field, and the run would have written about 905 cards or zero depending on an unordered query.

That was fixed on the night of 2026-11-29 by a settings row that makes those 73 skip, which removed the exposure. It did not remove the trap. Both halves of the mechanism were still there for the next field anyone adds.

## The ordering

`ORDER BY p.lead_id, p.enrollment_id`.

The order is **total**, which is the part that matters. `p.lead_id` alone is not guaranteed unique here: nothing in the schema forbids two profiles pointing at one lead, and a partial order leaves the tie to the planner, which puts the non-determinism straight back. `p.enrollment_id` is the profile's own key.

Cheap, too. The pool is about a thousand rows and the run spends four and a half minutes in GoHighLevel API calls, so the sort is not measurable against it.

## The canary's scope

A GHL v1 key is **one sub-account**. One pass writes to as many sub-accounts as `ghl_account_routes` names, and the journey field has to exist in each of them separately. Verifying once per run proved the field existed wherever the first written lead happened to live and proved nothing about the rest, so a second sub-account missing the field was silently unverifiable: every write there would return HTTP 200, store nothing, and be counted as written.

The old comment on `verifyWriteLanded` asserted this was "a property of the run, not of one lead." It is a property of the **sub-account**. That comment is corrected in place rather than left to mislead the next reader, which is the same reason the service's header in the backfill change was rewritten rather than quietly flipped.

Measured on 2026-11-29: the default sub-account reported 25 custom fields and not the journey one; School of Data Analytics reported 96 and had it. That was found by probing GoHighLevel by hand, which is exactly the check this canary exists to make unnecessary.

**The key is the account and the field together.** Keying on the field alone would collapse two sub-accounts that share a field name into one destination and verify only the first, which is the same blindness in a different disguise. A mutation test covers precisely that.

## The abort contract is unchanged, deliberately

Any canary failure still stops the pass. Only the **scope** changed, not the severity. Letting the run continue past a failed destination while skipping that account was considered and left out: it needs a new result field and a new partial-success state, and the simplest behaviour that cannot report fiction is to stop. With today's routing there is one writing destination, so the observable behaviour is identical; the difference appears the first time a second route is added.

## A regression I introduced and caught in the same sitting

The first draft of the canary change called `resolveWriteTarget` for **every written lead**, because the resolution moved out of the `if` that used to guard it. That is roughly 905 calls on today's pool, and `getSetting` has no in-process cache, so each one reads the database.

Memoised per lead source instead: six sources, six reads. Holding one view of the routing for the duration of a pass is also the more defensible behaviour, since a setting edited halfway through a four-minute run would otherwise send the first half of the pool to one account and the second half to another, with one canary covering the half nobody was worried about. A mutation test now fails if the memoisation is removed.

## Tests

A new `journeySummaryData.test.ts` for the ordering. It mocks the database to return an empty pool and reads only the first statement, because `loadJourneyTargets` short-circuits on an empty base result, so nothing else needs standing up. It also mocks `explorerContactabilityService` to cut the model chain: that module pulls in `models/index`, whose `Model.init` calls need a real Sequelize instance, which the mocked database deliberately is not.

Four new runner tests, including the missed bug stated directly: two sub-accounts, the second returning success and storing nothing, now caught on its first write instead of running the pool blind.

## Method note

The first mutation run was wrong and its result had to be thrown away. The restore step used backend-relative paths in a repo-root `git checkout`, so it failed, `&&` short-circuited the directory change, and four of the five mutations then ran against a file that did not exist while reporting `Tests: 0 total`. The M1 mutation was still sitting in the tree when the "restored control" ran, which is why that control showed failures. Redone with correct paths, a control run first, and a clean `git status` asserted at the end.

Also worth recording: the M1 control grep counted every `ORDER BY` in the file rather than the specific clause, so it did not prove the deletion landed. The test failure did. M2's control was correctly scoped to the exact clause.

## Still open

- Kes's per-channel pause rule, which must not ship before her re-push populates `reached` and `caller`. Measured 2026-11-30: 11 profiles are suppressed today, all with `reached` NULL and no caller, and `caller` is NULL on all 1,300 rows, so the rule as specified would match nothing and release every paused person rather than refining the pause.
- The GHL SMS reply webhook still has no authentication or signature check.
- Nothing reads the three call fields yet, so a logged call still changes nothing downstream.
