# Session CC-20261130-q4r7

Workstream: AF12.24 piece 1 — the capability confirm control on `/admin/tool-requests`.
Worktree `C:/dev/wt-af1224`, branch `workstream/af1224-capability-confirm-control` off
`origin/main` at `b0b69a705`.

Scope confirmed by Ali 2026-11-30 ("word - next"). One phase, one PR: the confirm control only.
Piece 2 of AF12.24, the approval-to-Claude-Code handoff modelled on `finderBuild.ts`, is a
separate PR and is **not** in this change. Merge is Ali's click.

## Why this exists, measured

Production, 29 and 30 November 2026, read-only queries and a grep of the bundle nginx serves:

- `agent_domain_capability_confirmations`: **0 rows**. Ever.
- `agent_domain_tool_grants`: **0 rows**, against **5** submitted tool requests and **0** recorded
  decisions.
- `agent-domain-capability-confirmations` in the served frontend bundle: **0 files**. Its sibling
  `agent-domain-tool-requests`: **15 files**.
- Ladder: 73 rungs across 10 domain boards, 8 graded, every one of them at L0 to L2.
  **L3-TOOL-REQUEST graded 0 of 10. L4-AGENT-WATCHED graded 0 of 10.**

The route, controller, service, contract, model and table have existed since AF11.0. Nothing had
ever called the endpoint, so no capability could reach `confirmed`, so `agentToolGrantService`
refused every grant with `capability_not_confirmed`. L3 was closed rather than slow.

## Phase log

- [x] AF12.24 piece 1 — capability confirm control
  - Date: 2026-11-30
  - Session: CC-20261130-q4r7
  - What changed: Three files added or touched, no backend change at all.
    (1) New `frontend/src/services/capabilityConfirmationApi.ts` — `fetchConfirmation` and
    `confirmCapability`. Its own file because `agentDomainApi.ts` is 784 lines, past the 500-line
    hard ceiling, and CLAUDE.md says the next change to such a file splits it before adding code.
    It owns two behaviours: translating the controller's deliberate 404 into a first-class
    "no row recorded" state in exactly one place, and pruning empty evidence fields so the key is
    absent rather than an empty string, which is what keeps the contract's `evidence_incomplete`
    able to name every missing field at once.
    (2) New `frontend/src/components/admin/toolReview/CapabilityConfirmPanel.tsx` — four states
    (recorded, nothing recorded, no capability named, could-not-read), the five evidence fields
    bounded at the contract's own `EVIDENCE_FIELD_MAX`/`EVIDENCE_SUMMARY_MAX`, every 409 refusal
    rendered as a list rather than the first one, and copy that says plainly that confirming
    grants nothing.
    (3) `AdminToolRequestReviewPage.tsx` — the panel mounted as its **own** SectionCard above
    "Your decision", keyed on the request id, plus a header section recording the measurement.
  - Verification: new suite `CapabilityConfirmPanel.test.tsx` — **Test Suites: 1 passed, Tests: 7
    passed**. Regression: `--testPathPattern toolReview` **4 suites / 58 tests passed**;
    `--testPathPattern AdminToolRequestReviewPage` **1 suite / 60 tests passed**.
    `node scripts/lint-explorer-copy.js` OK, 77 copy values across 3 files. Full frontend suite
    run: see the Notes line below. `tsc --noEmit -p frontend/tsconfig.json` reports 10 errors, all
    of them `@dnd-kit/core`, `@dnd-kit/sortable` and `@dnd-kit/utilities` unresolved in
    `TimelineBuilderPanel.tsx` and `TimelineEditorTab.tsx`; all three are declared in
    `frontend/package.json` and absent from the linked `node_modules`, so this is an install gap in
    the local environment and not a break this change introduced. **No file touched by this change
    appears in that output.** CI installs them and is the authoritative typecheck.
  - Notes: Deliberately **not** a verb on `DecisionPanel`. That panel's own header carries AF11.3's
    warning that a console granting a tool and lifting an autonomy level in one action means
    nobody separately decided the second; confirming a capability and settling a tool request are
    two decisions and get two controls.
    **Assumption logged, 1 of 1:** built for `CONFIRMING_ROLE = 'super_admin'` as the service
    already enforces it. Whether a confirmation may be delegated to the named accountable human is
    an open governance question raised in AF12.25 and unanswered at the time of writing. It is
    additive: delegation later changes one role predicate and who sees the button, not the button
    or its evidence form. The panel deliberately does **not** hide its button on a client-side
    role guess, so a non-Super-Admin reads the contract's own `confirmer_not_super_admin` sentence
    instead of finding a control missing.
    The worktree's `node_modules` are junctions to the main checkout. `npm install` was **not**
    run: doing so in a worktree pruned the main checkout's `.bin` tree-wide on 2026-11-29. Any
    `git worktree remove` on `C:/dev/wt-af1224` must `cmd /c rmdir` the three junctions first.

## Not in this change

- Piece 2 of AF12.24: the approval-to-Claude-Code handoff. Copy `finderBuild.ts`, fill the already
  named and already empty `approve_and_continue` decision value, keep its scope-equality check so
  what was approved is what gets applied.
- AF12.25: Aleem has an `org_members` row and no `admin_users` row, so the accountable human named
  in the `product_experience` record cannot open the agent at all.
- AF12.26: no raw-colour allow-list exists, so the token drift audit has no measurable threshold.
