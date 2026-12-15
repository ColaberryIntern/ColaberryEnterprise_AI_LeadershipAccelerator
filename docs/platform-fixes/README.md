# Platform fixes, December 2026

Source of truth for the Basecamp list **Platform Fixes (2026-12-15)** (list 10609675745,
AI Systems Architect Accelerator).

- `PLATFORM_FIXES_AUDIT_2026-12-15.html` is the audit every ticket on that list rests on.
  It records, per Platform Changes ticket, whether the reported defect is still open on
  `origin/main`, and names the file and line that produced each verdict.

## Why this folder exists

Three of the six open Platform Changes tickets describe work that already shipped in
November. The ticket text is confident, detailed and stale, and the overdue bot keeps
bumping it, so the list reads as "nothing has happened" when most of it has. Anyone
planning work from those tickets must re-verify against `origin/main` first.

## Corrections already made to the audit itself

PF0.1 re-checked the audit's own claims and found two wrong. Both are recorded in the
document under "PF0.1 re-verification" rather than silently edited:

1. Watch-beat save origins are **three**, not two. The audit's "two" came from a
   truncated grep; the P0 ticket's original claim was right.
2. CB System's Basecamp behavior is **not** in `backend/src/routes/admin/cbSystemRoutes.ts`,
   and it is **not** in `daraCbSystemBasecampClient.ts` / `daraBasecampGatewayService.ts`
   either, which was PF0.1's own first answer and also wrong. It is in `scripts/ops-engine/`,
   with the to-do close path going through `scripts/lib/bcCloseGate.js`. Three wrong guesses
   in one row: the lesson recorded in the document is that a search matching a *name* is not
   evidence the *behavior* is there.

## A PR number from 19-22 November will not resolve, and that is not a missing fix

`origin/main` has **no first-parent history between 19 and 22 November 2026**. The oldest
first-parent commit in that window is `599cd3cf04fa1b02c1aa76839d3093916c2a2b98` (PR #4369),
dated 23 November. Everything merged on 19-22 November was re-landed through that commit, and
the original merge commits survive only on stale `origin/docs/*` and `origin/fix/*` branches.

Two tickets on this list hit it, and both cost a cycle before the cause was found:

| Ticket | Says it shipped as | Actually reached main as | Original merge commit |
|---|---|---|---|
| 10529831044 (campus view-as) | PR 4241, 19 Nov | `599cd3cf04`, PR #4369, 23 Nov | `8f1063886`, not on main |
| 10529979003 (artifact pipeline) | PR 4244, 19 Nov | `599cd3cf04`, PR #4369, 23 Nov | `99331529ff`, not on main |

In both cases `gh pr view <n>` reports the PR `MERGED` into `main`, while
`git merge-base --is-ancestor <merge commit> origin/main` returns non-zero. Both statements are
true at once.

**So: never settle whether a fix is live by searching merge subjects, and never report a PR as
"not on main" on that basis.** Check the content at a commit, or use
`git log origin/main -S "<symbol>" -- <path>` to find where the behavior actually arrived. Any
ticket written in that week will look like it describes work that never landed.

Treat the document as the current state, not as a historical record: when a later ticket
finds drift, add a dated verdict row rather than rewriting an earlier one.
