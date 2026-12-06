# CC-20261109-k2w7 - The unsubscribe parser: what it actually did

**Date:** 2026-12-06
**Branch:** `workstream/mandrill-inbound-unsub-guard`
**Basecamp:** https://app.basecamp.com/3945211/buckets/7463955/todos/10573814253

---

## Why this mattered

Before any agent send path goes `live`, the suppression list has to be trustworthy.
In `review` mode a wrong suppression only means a message is quietly not composed.
In `live` that list decides who gets contacted with nobody in the loop. The open
question was whether `unsubscribe:inbox_reply` had been suppressing people who never
asked.

## The answer, and it corrects what we believed

The 89 revocations across 47 leads are **two populations**, and splitting them by the
`via` recorded in `unsubscribe_events.reason` separates them cleanly. **No lead
appears on both paths.**

| Path | Leads | Trigger text actually stored | Verdict |
|---|---|---|---|
| `subject` | **38** (37 external, 1 staff) | literally "unsubscribe", average **11 characters** | **GENUINE.** The native Apple/Gmail `List-Unsubscribe` mailto flow sends a reply whose subject IS the word. |
| `body` | **7** (3 external, 4 staff) | no opt-out language in their own text | **MISFIRE.** |
| `body` | 1 (external) | a real opt-out phrase | genuine |

**The previous note claimed "41 real prospects suppressed invisibly since June."
That was wrong**, because it treated the subject path as suspect. The number wrongly
suppressed is **6** (3 external prospects, 3 staff) once anyone carrying a
trustworthy revocation from another source is excluded. Memory has been corrected.

### The mechanism is proven, not inferred

- **12 emails across 3 leads carry the opt-out keyword ONLY BELOW the quoted-history
  marker.** Above the quote, the sender said nothing of the kind.
- **8 emails across 3 leads quote our own campaign footer**, which reads
  `Not relevant? Unsubscribe or reply "unsubscribe"`. Every reply to a campaign
  therefore carried the word at least twice.
- **Lead 22910 took ten revocations in the same minute** on 2026-07-09, none of the
  openings containing an opt-out word.

### A limitation I am not going to paper over

**Nothing links a suppression to the email that caused it.**
`unsubscribe_events.metadata` is empty on all 64 rows and `basis` is null on all 89
consent rows. A control I ran over the subject-path victims returned **zero**
matching rows in `inbox_emails`, which proves the address join is incomplete: those
messages are no longer stored, or arrived at an address that does not match the lead
row. So two large buckets in my quote-position test are other mail from the same
senders, not evidence either way.

The findings above rest on the rows I could match, plus the repeat-firing pattern,
plus the dates. That is enough to act on and not enough to call it exhaustive.

## The fix already existed and sat unmerged for four months

`detectInboxUnsubscribeIntent` exempts staff domains, reads only the text above
quoted history, and accepts a bare "unsubscribe" only in a short reply. It was
**written 2026-07-15** on branch `harden/unsubscribe-matcher`, whose own commit
message says **"Not deployed here."** It reached main on **2026-11-23**.

Every bad row after mid-July was preventable by merging work that was already done.

**Verified empirically rather than from the code comment**, because a code comment
is not authority: **7,090 inbox emails processed since the fix** (newest 2026-12-06
18:33, so the sweep is live) and **zero new `inbox_reply` revocations**. The only
revocation source since is `unsubscribe:unsub_link`, 14 rows across 14 distinct
subjects, one each, exactly as a real unsubscribe link behaves.

## What this PR fixes: the path that was still broken

The Mandrill inbound webhook carried a **second** keyword list that was never
tightened. It matched the whole body with no quote stripping, had no staff
exemption, and additionally held the bare substring **`'stop'`**, which catches
"stopped by", "non-stop" and "bus stop". Anchored STOP is correct for SMS and wrong
for an email body, where it is ordinary prose.

**That is the path replies to Maya arrive on.** It is quiet today only because
little inbound mail routes through Mandrill. 8 of its 9 revocations have no opt-out
language in the opening text.

The second list is deleted. The webhook calls the same detector. The stored reason
now records **the surface that actually matched** instead of the first 100 characters
of the raw body, which is a direct fix for the audit gap above.

## Why the detector changed modules

Adding two imports to the webhook **broke five controller suites**, because they
mock `unsubscribeEnforcementService` and list only the side-effecting functions they
use, leaving the detector `undefined`.

That is a design problem rather than a test problem: a decision made of string
comparisons should not require a database to be mocked. `topReplyText` and
`detectInboxUnsubscribeIntent` now live in
`services/unsubscribe/inboxUnsubscribeIntent.ts`, which imports nothing at all. The
service re-exports both, so every existing importer and test is unchanged, and the
five suites pass **without their mocks being touched**.

I could have added two names to five mocks instead. That would have left the next
caller to hit the same wall.

## Changes

| File | What |
|---|---|
| `services/unsubscribe/inboxUnsubscribeIntent.ts` | NEW, 156 lines - the pure detector, moved, with the measured history in its header |
| `services/unsubscribeEnforcementService.ts` | detector extracted, re-exported (265 to 191 lines) |
| `controllers/mandrillWebhookController.ts` | second keyword list deleted, shared detector called, matched surface recorded |
| `controllers/__tests__/mandrillInboundUnsubGuard.test.ts` | NEW - 18 tests |

The webhook controller is **611 lines, over the 500 ceiling**, so the change there is
deliberately **net-negative**: a list deleted, a call in its place. The two files
that gained content are 191 and 156 lines.

## Verification

- **18 new tests**, including **controls that the OLD list really did match** all
  four pieces of innocent prose and the quoted-footer reply. Without those, the
  change could be justified against a bug that never existed.
- **787 passing across 71 controller suites**, 0 failures, with the five previously
  broken suites green and their mocks untouched.
- **5,657 passing across 419 inbox and service suites**, 0 failures.
- `tsc --noEmit` exit 0, with a planted control proving the compiler reads the new
  module: `inboxUnsubscribeIntent.ts(55,7)`, then restored.
- Test-typecheck baseline: **399 errors across 140 files, matched exactly, both
  directions.**

### Mutation testing: 6 of 6 caught, no survivors

| Mutation | Result |
|---|---|
| M1 - bare `'stop'` put back into the phrase list | **CAUGHT**, 4 failed |
| M2 - staff exemption removed | **CAUGHT**, 2 failed |
| M3 - whole body matched instead of the text above the quote | **CAUGHT**, 2 failed |
| M4 - short-reply cap removed, bare word always counts | **CAUGHT**, 1 failed |
| M5 - controller stops passing the sender, killing the exemption | **CAUGHT**, 1 failed |
| M6 - stored reason drops the matched surface | **CAUGHT**, 1 failed |

M5 matters most: it is the mutation that would look harmless in a diff and quietly
disable the staff exemption from the caller's side rather than the detector's.

## What this does NOT do

- **It does not undo the 6 existing wrong suppressions.** That is a production write
  on a compliance table. Decision taken 2026-12-06: fix this path first, then
  reinstate as a reviewed, idempotent script, because reinstating before the fix
  risks the same bug re-suppressing them on their next reply.
- Nothing here sends anything, changes a flag, or writes to production.
- The 38 subject-path revocations are genuine and are deliberately left alone.
