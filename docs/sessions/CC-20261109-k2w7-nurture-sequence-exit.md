# CC-20261109-k2w7 — Nurture: the sequence ends at 20 emails

- [x] Add the exit condition that bounds the programme
  - Date: 2026-12-02
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/maya/nurture/nurtureAudience.ts` gains `NURTURE_MAX_EMAILS = 20`, a derived `NURTURE_SEQUENCE_DAYS`, and a `sequence_complete` exclusion on `nurtureEmailsSent`; the suite gains a describe block for the exit; `backend/src/scripts/previewMayaNurture.ts` counts sent emails from the ledger and caps its projection at the sequence length.
  - Verification: **31 tests pass**. **Mutation-tested three ways**: never ending fails 5, an off-by-one (20 still due) fails 5, typing the span as 45 instead of deriving it fails 2. Control and restore both 31/31 with `git status --porcelain` empty. Backend `tsc --noEmit` clean.
  - Notes: PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4631

## The ask, and why it is the important one

Ali, 2026-12-02: *"exit condition 20 emails which should take about 60 days"*.

Both halves are right, and the second follows from the first: 20 emails at a 3-day cadence is exactly 60 days.

This is the change that makes the programme **bounded**, which was the one genuine risk left in it. Every earlier volume figure assumed nobody ever leaves, so the daily send only accumulated:

| | no exit | exit at 20 |
|---|---|---|
| day 30 | 36/day | **36/day** |
| day 90 | 109/day | **73/day** |
| day 180 | 218/day | **73/day** |
| day 365 | 442/day | **73/day** |

With an exit, a person is in the programme for 60 days and then done forever, so the population settles at `arrivals x 60` and the daily send settles at `arrivals x 20`. At the measured 3.63 eligible arrivals a day that is **73 emails a day, reached at day 60 and flat after**.

The starting volume was never the problem. The slope was.

## The span is derived, not typed

`NURTURE_SEQUENCE_DAYS = NURTURE_MAX_EMAILS * NURTURE_CADENCE_DAYS`.

Ali stated both numbers, so they have to agree. Writing `60` as its own constant would let a later cadence change to 7 quietly turn "about 60 days" into 140 while every comment still said 60. A test asserts the product equals 60, and mutating the constant to a typed `45` fails it.

## Order, and why finished beats recent

`sequence_complete` is checked **before** `contacted_recently`. Finishing is permanent for this programme; recency is a this-week fact. Reporting a finished person as "contacted recently" would imply they come back in three days, which they never do.

Over the limit still reads `sequence_complete` rather than erroring, so a replay or a miscount cannot reopen a completed sequence. That is asserted at 99 as well as 20.

## The counter does not exist yet, and the script says so honestly

`nurtureEmailsSent` is counted from `maya_email_ledger` with `purpose = 'nurture'`. That table is created on first use and does not exist in production yet, so the preview script checks `to_regclass` and substitutes a zero stand-in rather than failing on a missing table. Every person therefore reads 0 today, which is true: nothing has been sent.

The purpose string `'nurture'` is also forward-looking — the only template that exists is `explorer_welcome`. When the copy is written, its purpose has to match or the counter silently stays at zero and nobody ever exits. Worth a check at that point.

## Not done here

- **No copy still.** The exit bounds a programme whose words nobody has written.
- **Nothing is wired.** No caller, no flag, no setting.
- **The `'nurture'` purpose is a forward reference.** It must match whatever the eventual template uses, or the exit never fires.
- Merge is Ali's click. Backend-only, so nothing is live until the backend is redeployed.
