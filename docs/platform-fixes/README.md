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

## A PR number from 19-22 November looks missing here, and the cause is the clone, not the history

**RETRACTED AND REPLACED 2026-12-16.** An earlier version of this section said that `origin/main`
"has no first-parent history between 19 and 22 November 2026", that everything merged that week
"was re-landed through `599cd3cf04` (PR #4369)", and that the original merge commits "survive only
on stale `origin/docs/*` and `origin/fix/*` branches". **All of that is false about the
repository.** It was true only of one worktree. The previous wording is kept here, struck through
in intent, so nobody re-derives it from a half-memory.

The actual cause: **`C:\dev\wt-ri-sweep` is a shallow clone**, grafted at `599cd3cf04` dated
23 November. Nothing before that date is reachable from `origin/main` *in that clone*, so every
local reachability command answers about the graft rather than about `main`.

```
git rev-parse --is-shallow-repository                 -> true
grep 599cd3cf04 "$(git rev-parse --git-common-dir)/shallow"   -> present (48 graft points)
git log origin/main --reverse --pretty=%h --date=short | head -1  -> 599cd3cf0, 2026-11-23
```

Asked authoritatively, both "missing" merge commits are plain ancestors of `main`:

```
gh api repos/<owner>/<repo>/compare/99331529ff20044b48e07391e76b97957576fcdb...main
  -> {"status":"ahead","ahead_by":3117,"behind_by":0}
gh api repos/<owner>/<repo>/compare/8f1063886...main
  -> {"status":"ahead","ahead_by":3120,"behind_by":0}
```

`behind_by: 0` means nothing in those commits is missing from `main`.

| Ticket | Ticket says | What is actually true |
|---|---|---|
| 10529831044 (campus view-as) | PR 4241, 19 Nov | **Correct.** Merge `8f1063886`, 19 Nov, is the commit that ADDED `HqRoomLink.tsx`, and it is an ancestor of `main`. |
| 10529979003 (artifact pipeline) | PR 4244, 19 Nov | **Correct.** Merge `99331529ff`, 19 Nov, is an ancestor of `main`. |

Both tickets were right. Nothing was re-landed. `599cd3cf04` is this clone's floor, not a landing
point, and PF1.1's "the fix actually reached main as PR #4369 on 23 November, not PR 4241 on
19 November" was wrong for the same reason - it is corrected on that to-do and in the session log.

### What to actually run

1. **`git rev-parse --is-shallow-repository` FIRST**, before trusting any local reachability
   result. In a shallow clone, `git merge-base --is-ancestor`, `git branch -r --contains`,
   `git log --since`, and `git log -S` are all answering about the graft boundary.
2. For "is this commit on main", use the server: `gh api repos/<owner>/<repo>/compare/<sha>...main`
   and read `behind_by`. `behind_by: 0` means it is an ancestor.
3. **Do not use `git log origin/main -S "<symbol>" -- <path>` to decide where a behavior arrived**
   in a shallow clone. That is the exact command that produced the wrong attribution above: it
   reported `599cd3cf04` for both pipeline fixes, and `53b1f5ba8` once more history was available -
   and `53b1f5ba8` is itself another graft point. It names the oldest commit the clone can see, not
   the oldest commit that exists.
4. `git fetch --unshallow` (or `--shallow-since`) before any archaeology that has to be right.

The standing lesson from the rest of this run still holds and is unaffected: verify a fix by its
**content at the commit that built the running image**, which needs no history depth at all. That
is why every liveness verdict in this run survived the error - none of them depended on history.

Treat the document as the current state, not as a historical record: when a later ticket
finds drift, add a dated verdict row rather than rewriting an earlier one.
