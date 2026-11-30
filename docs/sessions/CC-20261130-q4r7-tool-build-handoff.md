# CC-20261130-q4r7 — AF12.24 piece 2: carry an approved tool request into a build ticket

**Date:** 2026-11-30
**Session:** CC-20261130-q4r7
**Branch:** `workstream/af1224-tool-build-handoff`
**Ticket:** AF12.24 (Basecamp todo 10555452119)

`PROGRESS.md` is sealed, so this file is the log.

---

## What this is

The second and last piece of AF12.24. Piece 1 gave the review console a capability confirm
control and is live. This one gives an approval somewhere to go: one Basecamp ticket carrying the
AF11.6 scaffold and the prompt to paste into Claude Code.

`docs/AGENT_TOOL_REQUEST_HANDOFF.md` records the shape Ali approved:

```
REQUEST  ->  ALI APPROVES  ->  SCAFFOLD  ->  deploy  ->  GRANT
 (app)         (app)            (app)        (code)      (app)
```

plus the requirement that approval emit *"a tracked item that stays open until the tool actually
appears as registered"*. Four of those five boxes existed. The tracked item did not.

---

## The correction this piece started with

The ticket and PR #4531 both said piece 2 would fill the "already named, still empty
`approve_and_continue` decision value". **That was wrong, and it was mine.**
`approve_and_continue` belongs to `ops_approval_queue`, the AI Ops Command Center's Basecamp todo
triage (`OpsApprovalQueueItem.ts:12`, `opsRoutes.ts:910`, `approvalService.ts:39`). It has nothing
to do with a tool request. The tool-request verb is `approve_to_build`
(`ensureToolRequestDecisionSchema.ts:92,143`).

Discovery also found piece 2 was narrower than written:

| Promised | Actual state on 30 Nov |
|---|---|
| Surface the scaffold | `toolScaffoldRoutes.ts` emits it already, with **zero** frontend callers |
| Record the handoff milestone | `started_build` / `handed_over` already recorded AND already surfaced with working buttons on `AgentToolRequests.tsx` |
| A Claude Code command | Genuinely absent. `toolScaffold.ts` ends at "Create `<dir>` and add the three files." |

Ali chose the full handoff on 30 Nov. Both the ticket description and the PR body were corrected
in place, with the original text kept below the correction rather than edited away.

I also mischaracterized the merged approvals queue as "retired" earlier in the session. It is not:
`5eca54aac` shipped it on 25 Nov and it is in the running production commit. The correction is
recorded here because it was said out loud.

---

## What was built

| File | What |
|---|---|
| `backend/src/services/agentDomain/toolBuildHandoff.ts` | New. The service: pure prompt and ticket builders, plus `prepareToolBuildHandoff` with injected deps. |
| `backend/src/routes/admin/toolScaffoldRoutes.ts` | `POST .../:id/build-handoff`, beside the scaffold read it belongs to. Transport only. |
| `backend/src/services/agentDomain/__tests__/toolBuildHandoff.test.ts` | New. 20 tests. |
| `frontend/src/services/toolBuildHandoffApi.ts` | New. The client the scaffold endpoint never had. |
| `frontend/src/components/admin/toolReview/ToolBuildHandoffPanel.tsx` | New. The card. |
| `frontend/src/components/admin/toolReview/SelectedRequestDetail.tsx` | New. **The required split**, see below. |
| `frontend/src/components/admin/toolReview/__tests__/ToolBuildHandoffPanel.test.tsx` | New. 10 tests. |
| `frontend/src/pages/admin/AdminToolRequestReviewPage.tsx` | 507 -> 382 lines. |

### The split was not optional

Piece 1 pushed `AdminToolRequestReviewPage.tsx` to **507 lines**, past this repo's 500-line hard
ceiling. CLAUDE.md: *"When a file or function exceeds the hard ceiling, the next change to it MUST
split it before adding new code."* So the handoff card arrived with the split, not after it.

The seam: the page owns loading and deciding (the queue, the fetches, the two calls that record a
decision and carry out an assignment). `SelectedRequestDetail` owns the reading of one request and
holds no state of its own. 125 lines moved; the page is now 382.

### Properties copied from `finderBuild.ts`, deliberately

- **Scope equality.** The caller sends the tool name it was shown. A request edited since the
  approval is refused with the name it should have sent, so what was approved is what gets handed
  off.
- **Fail-soft.** A Basecamp failure is logged with a stable `error_class` and returned, never
  swallowed, and the prompt and three files come back anyway. The panel renders that as a warning
  and never as a success.

### Once-only without a new table

There is no row to put a unique constraint on, and the handoff doc warns against adding a third
concept beside change requests and capability tickets. So it uses the pattern CLAUDE.md prescribes
for exactly this: *"Basecamp todo create: check existing todos in target list by content+assignee
before POST."* The search is on the request id, which the ticket body always carries, and it reads
completed todos as well as open ones.

This is load-bearing because `basecampClient` deliberately never retries a POST after a timeout:
*"a retry would make a second list, to-do or comment... it fails, and the caller's own once-only
logic decides what happens next."*

### The prompt is prose, not a slash command

No skill for building an approved tool exists in `.claude/skills/`. Printing `/build-tool` would
be an instruction that fails the moment somebody tried it, and `.claude/skills/` belongs to the
DRI. Its last line is the handoff doc's definition of done: a request is satisfied when
`/api/admin/tools` reports `usable: true`, **not** when a row says approved and not when a PR
merges.

---

## Verification

| Gate | Result |
|---|---|
| Backend `jest` (new suites) | **30 passed, 2 suites passed** (`toolBuildHandoff` 20, `toolBuildHandoffTicket` 10) |
| Backend `jest` the two guard suites CI failed | **240 passed, 2 suites passed** after the boundary fix |
| CI, first push | **1 of 11 failed**: Backend unit tests, 2 suites of 3,521. See the boundary section below. Frontend build **passed**, which settles the local failure as environmental. |
| Backend `tsc --noEmit` | **Zero errors in the files this change touches.** 9 total, all `Cannot find module` for `@anthropic-ai/sdk` and `maxmind` in untouched files. |
| Frontend `jest` `ToolBuildHandoffPanel` | **10 passed, 1 suite passed** |
| Frontend `jest` `AdminToolRequestReviewPage` | **Passed** after the split, all 40+ tests |
| Frontend `jest` `CapabilityConfirmPanel` | **7 passed** |
| Frontend `jest` `walkthroughTargets` | **11 passed** |
| Frontend `tsc --noEmit` | **Zero errors in the files this change touches.** 11 total, all `Cannot find module` for `@dnd-kit/*` and `@twilio/voice-sdk`. |
| Frontend production build | **FAILED locally, environmental.** `Can't resolve 'bootstrap-icons/font/bootstrap-icons.css'`. Declared in `frontend/package.json` as `^1.13.1`, absent from the linked `node_modules`, imported only from `index.tsx:22`, which this change does not touch. **Not provable locally. CI is authoritative.** |
| Production | **Not deployed.** Merge is Ali's click. |

### Mutation test

The claim "the ticket body carries the request id" is the entire once-only mechanism, so it was
tested by breaking it. Removing the id from both the prompt and the ticket body failed **2 tests**,
including the one named for it. Restored and re-run green.

A single mutation would not have been enough: the id appears twice, once in the prompt and once in
the closing line, and removing only one leaves the invariant satisfied. That is a property of the
design rather than a weakness of the test, and the test asserts the invariant rather than the line.

### Not installing the missing packages

`npm install` in a worktree pruned the main checkout's `.bin` tree-wide on 29 Nov. Four separate
declared packages are missing locally (`@anthropic-ai/sdk`, `maxmind`, `@dnd-kit/*`,
`@twilio/voice-sdk`, `bootstrap-icons`). All are environmental and CI resolves them.

### A trap this run hit

The backgrounded build reported **exit code 0** while its own log said `BUILD_EXIT=1`. The 0 was
the shell's status, not the build's, which is the trap `docs/AGENT_TOOL_REQUEST_HANDOFF.md` records:
*"Read tsc's own exit code, not the shell's."* The `echo "BUILD_EXIT=$?"` appended to the log is
what caught it. Keep appending it.

---

## CI caught an architectural boundary I broke

The first push failed **Backend unit tests**: 2 suites of 3,521, with 57,143 tests passing around
them. Both failures named the same thing.

`backend/src/services/agentDomain/` is forbidden from reaching an outbound client, and the rule is
enforced rather than documented. `agentDomainStoryIntegrity.test.ts` sweeps every `.ts` file in
that directory for a module specifier matching
`/emailService|nodemailer|mandrill|basecamp|googleapis|calendar|synthflow|twilio|axios|node-fetch/i`
and asserts the offender list is empty. It carries a positive control, a multi-line `emailService`
import, specifically so the sweep cannot go blind without a test saying so. A verifier once planted
exactly that fixture and all 40 tests passed, which is why the check now matches specifiers rather
than statements.

`toolBuildHandoff.ts` imported `../ops/basecampClient` twice. The directory's promise is that
nothing in it can send anything, and a handoff that opens a to-do is precisely that.

**The fix follows the boundary rather than working around it.** The service already took its I/O as
injected deps, so only the deps factory moved:

- `agentDomain/toolBuildHandoff.ts` keeps the decision logic, the pure builders, and `requestDeps()`
  reading its own two tables.
- `ops/toolBuildHandoffTicket.ts` is new and holds `findHandoffTicket`, `openHandoffTicket` and
  `ticketDeps()`, on the side of the fence where Basecamp is allowed.
- The route composes them: `{ ...requestDeps(), ...ticketDeps() }`.

`ops/__tests__/toolBuildHandoffTicket.test.ts` came with the move, 10 tests, because the search is
the entire once-only guarantee: it asserts both completed states are searched, that the match is on
the request id, that a match with no url is ignored, and that an empty request id asks Basecamp
nothing rather than matching every description.

After the fix: both guard suites pass, **240 tests**. No local mutation was needed to prove the
guard bites, because CI already proved it.

## Then a comment about the first guard tripped a second one

The next CI run cleared both guard suites and failed one different test:
`voiceInventorySnapshot.test.ts`, with the committed Voice Studio inventory saying `MENTION: 150`
against a generated `151`.

The cause was the comment written for the fix above. It **quoted** the forbidden-specifier pattern
verbatim, and that pattern contains `synthflow`. `voiceInventory.ts` collects every tracked file
under `backend/src`, `frontend/src`, `scripts` or `nginx` whose content matches `VOICE_SEARCH`, and
`synthflow` is one of its terms. So a Basecamp helper was classified as a voice file on the strength
of a comment explaining a completely different rule.

Two ways out, and the choice matters:

- Regenerate the committed snapshot. That is the sanctioned flow when a file genuinely touches
  voice, and it would have made CI green.
- **Stop matching**, which is what shipped. This file has nothing to do with voice, and a
  regenerated snapshot would have carried a permanent false row in a deliberately hand-checked
  inventory. Paraphrasing the list and pointing at `FORBIDDEN_SPECIFIER` by name keeps both guards
  honest.

The comment now says why it does not quote the pattern, so the next person does not helpfully paste
it back in. `EXCLUDE` drops `__tests__/`, `.test.` and `.md`, so the test file and this log are out
of scope and can quote freely.

**Lesson worth keeping:** in this repo, prose inside a source file is scanned by at least two
different guards. A comment is not inert.

## Assumptions logged

1. **The ticket lands in Ali Personal's Agent Factory list, assigned to Ali, due in 3 days.**
   Bucket `7463955`, todolist `10406233777`, assignee `17454835`, all env-overridable
   (`AGENT_TOOL_HANDOFF_BC_*`). Reversible by env var, no redeploy of logic needed.
2. **The prompt is prose rather than a slash command.** Writing a `build-approved-tool` skill would
   make it one line, and that is a DRI decision about `.claude/skills/`, not an implementation
   detail. Flagged to Ali rather than assumed.

## Not in this change

- No new table, no migration, no second approval spine.
- No automatic handoff on approval. Opening the ticket is its own click, for the reason
  `DecisionPanel`'s header gives about the grant: one click that does two things means nobody
  separately decided the second.
- Nothing is registered or deployed. Registration is compile-time, and no honest design can say
  otherwise.
- The redesigned approvals queue row still shows no confirmation state, so an approver clicks
  through before learning a request is ungrantable. Separate ticket, out of scope here.
