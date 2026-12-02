# CC-20261109-k2w7 — Maya nurture: the audience rule, in shadow only

- [x] Build the campaign-exclusion and 3-day cadence audience rule, and measure it in shadow
  - Date: 2026-12-01
  - Session: CC-20261109-k2w7
  - What changed: new `backend/src/services/maya/nurture/nurtureAudience.ts` (the one statement of who may be contacted), its test suite, and `backend/src/scripts/previewMayaNurture.ts`, a read-only shadow report. No send path, flag or setting was touched.
  - Verification: **21 tests pass**, covering the 2-day/3-day cadence boundary, every exclusion in isolation, first-reason-wins ordering, the funnel's sum-to-whole invariant, and both inverted definitions. Backend `tsc --noEmit` clean. Shadow report run read-only against production.
  - Notes: PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4616

## The ask, and the two definitions that invert the obvious reading

Ali, 2026-12-01: *"Maya should be sending an email to all people with no paid accounts an email every 3 days... They should not conflict with campaigns because if they are in a campaign, then they should not be sent by this process."*

He chose **"build exclusion, run in shadow first"** from three options. Both load-bearing definitions were measured against production before being chosen, and both are the opposite of what the sentence implies.

### "No paid account" is not `payment_status`

| | count |
|---|---|
| Enrollments at `payment_status = 'pending'` | **1,520** of 1,672 |
| Enrollments with `amount_paid > 0` | 60 |
| **Leads with a "paid" enrollment by that column** | **57** |
| Enrollments that are `status = 'active'` but `payment_status = 'pending'` | **1,484** |

Payments run through PaySimple, which mints its own customer and does not write that column back. A filter built on it would class **1,484 active students as unpaid and mail them**, which the standing rule against bulk student email forbids. So the signal is an **active enrollment or an active subscription** — `has_account`, not `paid`. The exclusion is named for the claim it can actually support.

### "In a campaign" means in a running one

`campaign_leads` holds **22,093 `completed`** memberships against **1,052 `active`** ones. Excluding anyone who was *ever* in a campaign would suppress **14,274 of 25,828** leads — more than half the list — over campaigns that have finished. The conflict Ali described is with a campaign still working the person, so the rule is membership `active` **and** the campaign itself `active`. Both halves matter: a paused campaign with active memberships is not mailing anybody.

## What the shadow report actually found

Read-only, production, 2026-12-01:

| verdict | people | share |
|---|---|---|
| **DUE** | **23,142** | 89.6% |
| `has_account` | 1,511 | 5.9% |
| `in_running_campaign` | 853 | 3.3% |
| `unsubscribed` | 322 | 1.2% |
| `no_email` | 0 | — |
| `contacted_recently` | 0 | — |

**23,142 people is 7,714 emails a day at a 3-day cadence.** The platform has sent **47,940** emails in its entire history, so this programme would exceed that every seven days. That number is the reason the shadow step existed, and it is now a measured fact rather than my estimate.

`contacted_recently` is zero because only 2 of 1,306 journey profiles carry a contact inside 3 days, and those fall into an earlier bucket. It will stop being zero the moment the programme runs once.

## Design notes worth keeping

**The rule is TypeScript, not SQL.** Every exclusion could have been a `WHERE` clause. Then the rule deciding who gets mail would live in a string inside a script, be untestable at its boundaries, and drift from whatever the send path eventually uses. The module is the single statement of the rule; the script only feeds it facts.

**First matching reason wins**, so a funnel built from the counts sums to the population with no double counting. `nurtureExclusions` returns every reason for the case where a report needs them, and a test asserts that the ordering changes only the label a person is reported under, never whether they are excluded.

**`null` is not "0 days ago".** Never contacted is eligible. Treating a null timestamp as the epoch mails everybody forever; treating it as today mails nobody ever.

**A future timestamp is not eligible early.** Clock skew or a bad import must never make somebody due sooner than the cadence allows.

**Addresses are masked in the report** (`ab***@domain`), because a report pasted into a ticket must not carry contact details. The counts are the deliverable.

## Ali narrowed the rule, and the literal reading was an empty set

Two follow-ups changed the programme substantially, and the second one could not be implemented as written.

**"We are not backfilling. Just the new emails moving forward."** That caps the starting volume but not the slope: with no exit condition the population accumulates and the daily send grows linearly forever.

**"This should only go to explorer's that aren't in a campaign. Once they pay and get into a batch, they are no longer sent by this process. Once they are added in any campaign, they are excluded from this process."**

Taken literally alongside the earlier "keep excluding anyone with an enrollment", that is **permanently empty**, and it was measured at exactly 0 rather than reasoned about:

| | count |
|---|---|
| Explorers | **1,306** |
| …with an **active** enrollment | **1,306** |
| …who have actually **paid** | **29** |
| …in any campaign | 491 |

Being an Explorer *is* having an unpaid signup, so "no enrollment" excludes the whole population. 1,277 sit at `payment_status = 'pending'` and 29 at `'paid'`. The only reading of "no paid accounts" that is not an empty set is **money**: `amount_paid > 0`, `payment_status = 'paid'`, or an active subscription. "Once they pay and get into a batch" is the same 29 people.

The same trap sits in the wider base: of 519 leads that arrived in 30 days holding an active enrollment, **4 had paid**.

## The rule as it now stands, and the volume

Base **Explorers**; exclude no email, unsubscribed, **paid** (money), **any** campaign membership, and contacted inside 3 days.

- **Standing pool: 810** eligible Explorers (not being backfilled, recorded for reference).
- **Forward-only arrivals: 3.83 eligible per day** on a 30-day window. The 7- and 14-day windows produced **one** eligible Explorer between them, so the near-term rate is far lower and the 30-day figure reflects a burst about 3-4 weeks ago. The likely cause is the campaign exclusion: new Explorers appear to be swept into campaigns quickly.
- **Projected daily send with no exit:** 38/day at day 30, 115 at day 90, 230 at day 180, 466 at day 365.

**That resolves the approval contradiction.** 38 a day is reviewable by hand, so the programme can run in `review` mode with Ali approving each message. The earlier 7,714/day figure was an artifact of backfilling the whole lead base.

**Three design points carried into the rule:**

- **`not_an_explorer` is the first exclusion, not a WHERE clause.** A caller that one day passes the whole `leads` table would otherwise widen the audience from ~810 to ~23,000 with nothing failing.
- **Any campaign excludes, not only a running one.** An earlier draft scoped it to running campaigns because 22,093 memberships are `completed`; Ali's wording settles it, and inside the Explorer population it costs 491 of 1,306.
- **The field is `hasPaidEnrollment`, not `hasEnrollment`.** That rename is the difference between 810 people and none, so the name carries the distinction.

**Mutation-tested, all three load-bearing rules:** making `paid` exclude everyone fails **9** tests; making any-campaign never exclude fails 3; dropping the Explorer base check fails 4. Control and restore both 23/23 with a clean tree.

## Not done here, deliberately

- **No copy exists for this programme.** The only Maya email template is `explorer_welcome`. What these 23,142 people would be *sent* is a separate decision, with the TWC "free" rule and the no-promised-contact rule both in play.
- **Nothing is wired to a send path.** No caller, no flag, no setting. `sendEmail` stays in review mode.
- **The approval contradiction is unresolved.** 7,714 messages a day cannot pass through per-message approval, so this programme only works in `live` mode, which is the thing Ali chose against two hours earlier. That is his call, not a code change.
- Merge is Ali's click. Backend-only, so nothing is live until the backend is redeployed.
