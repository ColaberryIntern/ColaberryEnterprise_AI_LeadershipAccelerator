# CC-20261109-k2w7 - Reinstating the 6: why it is a decision, not a script

**Date:** 2026-12-06
**Basecamp:** https://app.basecamp.com/3945211/buckets/7463955/todos/10573814253
**Status:** BLOCKED on a compliance decision. Nothing written to production.

---

## What this phase was meant to be

Ali's sequencing on 2026-12-06 was: fix the Mandrill inbound path first, then reinstate the
wrongly suppressed people. The fix shipped (PR #4764, deployed and verified in the container).
This phase was supposed to be the reinstatement, built as a reviewed idempotent script rather
than ad-hoc SQL.

It is not buildable as written, for a reason worth recording.

## First: the list is now exact, and two verdicts flipped

Every previous classification rested on a 70-character truncation of the trigger text. Reading
the **full** text changed two verdicts and the prospect/staff split.

| Lead | Who | What they actually wrote | Verdict |
|---|---|---|---|
| 252 | prospect | "i tried doing an rsvp, but it wouldn't let me" | **MISFIRE.** Trying to register. |
| 4442 | prospect | "do you have any openings in data analyst/business analyst" | **MISFIRE.** A job inquiry. |
| 2236 | staff (Ram) | "do you know who jairus is?" | **MISFIRE.** |
| 3093 | staff (Sohail) | "sure ali, i will look into it." | **MISFIRE.** |
| 8164 | staff | automated "external number check" alert | **MISFIRE.** |
| 22910 | staff | an alumni campaign quoted back, 10 firings in one minute | **MISFIRE.** |
| 9241 | prospect | "Please remove me from this mailing list. Thank you" | **GENUINE.** Leave suppressed. |
| 3486 | prospect | "Thank you for considering me for your upcoming event but **I am not interested**" | **LEAVE SUPPRESSED.** The match was a misfire; the outcome matches their stated wish. |

**6 wrongly suppressed: 2 real prospects (252, 4442) + 4 staff (2236, 3093, 8164, 22910).**

Two corrections to what I had previously reported:

- I said "3 external, 3 staff". It is **2 and 4**.
- I said the exclusions were leads carrying a trustworthy revocation from another source.
  **Measured: `inbox_reply` is the ONLY revocation source for all 8 body-path leads**, so nobody
  is excluded that way. The two exclusions are 9241 and 3486, on the plain meaning of their words.

## Second: their prior state is recoverable, which I had assumed it was not

`processOptOut` overwrites `Lead.status`, so I expected the previous value to be gone. It is
preserved indirectly: the `activities` table carries a `status_change` row per lead. 252, 2236 and
4442 were `contacted`; the rest were never advanced, so `new`. A reinstatement would therefore
restore an **evidenced** value rather than a guessed one.

## The blocker: four gates, and the fourth has no safe undo

An email opt-out writes in five places. Three of them are reversible:

| # | Gate | Undo |
|---|---|---|
| 1 | `leads.status = 'unsubscribed'` | Plain update. Prior value evidenced in `activities`. Read as a send gate in 10+ places including `communicationSafetyService`, `explorerContactabilityService` and `campaignLifecycleService`. |
| 2 | newest `consent_records` row is `revoked` | **Append-only.** `getCurrentConsent` orders by `captured_at DESC`, so a newer `granted` row flips the verdict with nothing deleted. |
| 3 | `campaign_leads.lifecycle_status = 'dnd'` | Prior value not recoverable. Re-enrolling a person in a July campaign is a new marketing decision, not an undo, so it should be left alone. |
| 4 | **a row EXISTS in `unsubscribe_events`** | **No safe undo.** |

Gate 4 is the blocker. `services/maya/nurture/nurtureAudience.ts`:

```ts
if (c.leadStatus === 'unsubscribed' || c.hasUnsubscribeEvent) return 'unsubscribed';
```

`hasUnsubscribeEvent` is a bare existence check against an **append-only compliance audit table**.
Fixing gates 1 and 2 leaves all 6 people still excluded from Maya's nurture audience. The only way
to clear gate 4 is to delete audit rows, which is the wrong move on a compliance table and would
destroy the evidence that the mistake happened.

## The defect underneath

**The audit trail is being used as a suppression list.** A row recording "we once mistakenly
suppressed this person" now suppresses them permanently, and correcting the mistake requires
erasing the record of it.

The clean fix is for the check to ask whether there is a *current, upheld* unsubscribe rather than
whether one ever existed, either by marking a row withdrawn (`withdrawn_at` + reason) or by having
the audience read the consent ledger, which already models supersession correctly through
`captured_at`.

That changes how opt-out suppression is evaluated. Under CLAUDE.md that is **compliance posture and
therefore ESCALATE-tier**, so it is not built here.

## Also not undone

252 and 4442, the two real prospects, carry a `ghl_contact_id`, so `syncOptOutToGhl` also applied a
**DND tag in GoHighLevel**. Clearing it is an outbound write to an external CRM and is a separate
decision.

## Verification of this phase

All production access was read-only, SELECTs only. Queries covered: `leads.status` distribution,
full trigger text per lead, a regex test for real opt-out phrasing, `status_change` recovery,
the newest two consent rows per lead, the `campaign_leads` footprint, and a scan for any other
suppression table (none; `weekly_live_recap_optouts` is unrelated).

One trap caught here and worth keeping: **lead 2236's newest consent row has source
`backfill:unsubscribe_event`, not `unsubscribe:inbox_reply`.** A reinstatement script filtering on
the `inbox_reply` source alone would have silently skipped one of the six and reported success.

**Nothing was sent. Nothing was written. No flag was changed.**
