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

## Not done here, deliberately

- **No copy exists for this programme.** The only Maya email template is `explorer_welcome`. What these 23,142 people would be *sent* is a separate decision, with the TWC "free" rule and the no-promised-contact rule both in play.
- **Nothing is wired to a send path.** No caller, no flag, no setting. `sendEmail` stays in review mode.
- **The approval contradiction is unresolved.** 7,714 messages a day cannot pass through per-message approval, so this programme only works in `live` mode, which is the thing Ali chose against two hours earlier. That is his call, not a code change.
- Merge is Ali's click. Backend-only, so nothing is live until the backend is redeployed.
