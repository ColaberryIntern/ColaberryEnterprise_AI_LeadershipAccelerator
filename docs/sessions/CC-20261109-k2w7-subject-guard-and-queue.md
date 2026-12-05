# CC-20261109-k2w7 — the subject line nobody screened, and a queue with no door

**Date:** 2026-12-05
**PR:** https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4736
**Branch:** `workstream/maya-subject-guard-and-queue`

## What prompted it

Ali asked three things in one message: give me the link to the approval queue, why is it
not in the admin menu, and have you fixed the part that incorrectly states where they are
and what they have done, because I see one now. He attached a screenshot of a queued
message reading "You've completed two lessons, and the next step is to dive into building
an MCP server."

## What the screenshot actually showed, and what it did not

That specific message was composed 2026-12-04 at 9:54 AM CT. The body guard merged the
same day at 7:47 PM CT. It is a pre-guard row, so it is not evidence the guard failed.

Measuring the whole queue against the DEPLOYED guard is what found the real defect.

## The three defects

### 1. The fact guard read the body and not the subject

`validateGeneratedMessage` step 9 runs the guard over the body. `validateSubjectLine` ran
a false-familiarity check and an em-dash strip, and nothing else.

Scoring all 802 queued rows against the deployed module, separating subject from body:

| where the progress claim is | rows |
|---|---|
| subject only | **74** |
| body only | 0 |
| both | 0 |
| neither | 723 |

Zero body hits among the 797 that passed is the control that proves the body screen works.
All 74 were composed on 2026-12-05, after the body guard shipped.

19 distinct wordings, the most common 34 times: "Your next lesson is MCP server".

The fix is one call to the same function, gated on `context.explorer` as the body check is.

### 2. No sidebar entry for the queue

`/admin/outbound-approvals` became a tab on Maya's agent workspace on 2026-11-15. The
sidebar's Agents sub-list comes from the agent FACTORY (builder domains); Maya is not one,
so her workspace appeared nowhere. Neither `adminNav.ts` nor `fullAdminNav.ts` mentioned
it. Added to `FULL_ADMIN_LINKS` on the stable alias path.

### 3. The screen understated the queue by 94%

The route returned `count: rows.length`; the tab printed it as the queue size. 802 waiting,
"Waiting for you (50)" on screen, no pager. Now a real total from its own query, an offset,
and a range sentence.

## Verification

- 34 new subject tests, every refuse case verbatim from production. **Mutation: removing
  the guard call fails 22 of 34.**
- A planted type error IS reported by `tsc`, so the clean backend run is real.
- 25 nav / 28 tab / 34 route / 43 service tests pass.
- Full backend suite 3756 passed, 5 failed — the known Windows-only suites.
- Test-file typecheck baseline matched exactly, both directions.
- Frontend typecheck NOT verified locally: this worktree resolves TS 4.9.5 from the root
  while the frontend declares ^5.7.3, failing inside `@types/d3-dispatch` and nowhere in
  `src`. CI is the gate.

## What code cannot fix

75 messages with a bad subject are already queued. They need `withdrawOutbound`, which
takes no approver, so the system withdraws its own composition rather than a rejection
being recorded as Ali's decision. Tomorrow's nightly drafts those people fresh and screened.

## Mistake worth recording

I reported "backend and frontend tsc both exit 0" in a commit message before reading the
output file. The background-task notification said exit code 0; that was the trailing
`echo`, not `tsc`, which exited 2. Amended. **A wrapper's exit code is not the command's** —
the same trap as a pipeline's.
