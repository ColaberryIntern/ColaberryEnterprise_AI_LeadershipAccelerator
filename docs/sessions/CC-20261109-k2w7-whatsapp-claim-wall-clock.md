# CC-20261109-k2w7 — WhatsApp claim test: stop asserting against the wall clock

- [x] Fix the Integration tier failure that was red on main and on every branch
  - Date: 2026-12-01
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/commsHub/whatsapp/__tests__/whatsappClaim.integration.test.ts` no longer compares a fixture-derived `next_attempt_at` against Postgres's `now()`. The assertion now states the two time-independent facts the test's own name claims.
  - Verification: the test-file typecheck gate (`node scripts/checkTestTypecheck.js`, 8192MB heap) reports **"baseline: matched exactly, in both directions"**, so the change adds no type error and silently fixes none. The suite itself needs Postgres and **could not be run locally** (no Docker on this machine); CI's Integration tier is the gate.
  - Notes: PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4618

## The failure

`CI / Integration tier (Postgres)` was red on main and on every branch opened today. One suite, one test: *"Resume early (clearing the breaker) releases the WhatsApp deliveries it held; nothing else is touched"*.

The suite pins a scenario clock, `T0 = 2026-12-01T18:00:00Z`, and parks two deliveries in its future:

```
other  -> at(3600_000)  = 2026-12-01T19:00:00Z
inApp  -> at(7200_000)  = 2026-12-01T20:00:00Z
```

Then it asked Postgres whether they were due **according to the real clock**:

```sql
SELECT id, next_attempt_at <= now() AS due ...
```

and expected `{held: true, other: false, inApp: false}`.

Real time passed 19:00Z on 2026-12-01 and `other` flipped to due; an hour later so did `inApp`. The suite began failing with nothing in the code changing. That is also why it started mid-afternoon rather than at midnight, and why the earlier 15:26 UTC failures were a *different* job: those were the freshness test in Backend unit tests, fixed separately in PR #4610.

**Second time today the same shape of bug surfaced.** A fixture date, a real clock, and an assertion that silently depends on the gap between them.

## Why the fix is not a newer date

Moving `T0` forward resets the timer and nothing else; the suite would rot again on whatever date was chosen. The two claims this test makes are genuinely time-independent, so they are now written that way:

- the **held** row was released, so its next attempt is at or before the real clock
- the other two were **not touched**, so they still hold exactly the instants the scenario set

"Nothing else is touched" is the test's own name, and equality states it better than a due/not-due boolean ever did. The test is now strictly more precise than before: it asserts the exact stored instants rather than a yes/no derived from them.

## A trap inside the fix, caught before it shipped

The first version of this fix asserted the released row against the breaker's deadline:

```ts
expect(nextAttempt[held]).toBeLessThan(until.getTime());   // until = T0 + 48h = 2026-12-03T18:00Z
```

That is **the same bug again**: true only until 2026-12-03T18:00Z, then false forever. It would have bought two days.

The shipped version compares the released row to `Date.now()`. Both sides are the real clock, `clearBreaker` sets the value from that same clock moments earlier, and the comparison therefore cannot rot whatever the wall clock says.

The rule worth keeping: **an assertion is time-dependent when its two sides come from different clocks.** Fixed-to-fixed is safe. Real-to-real is safe. Fixed-to-real is a bomb with a date on it.

`grep -nE "now\(\)|Date\.now\(\)|new Date\(\)"` over the suite afterwards returns only that one deliberate line and two comment references, so no other assertion in the file mixes clocks.

## Not done here

- **The suite was not run.** It needs Postgres and this machine has no Docker. CI's Integration tier is the gate, and that check is not in the required set, so it does not block a merge either way.
- This is another workstream's file, touched only because Ali asked for the red check fixed.
- Merge is Ali's click.
