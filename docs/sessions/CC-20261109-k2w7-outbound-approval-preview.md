# CC-20261109-k2w7 — the outbound approval screen shows the message and why it exists

Date: 2026-12-04

## What changed

The Maya outbound approval screen showed the reviewer the raw bytes of an email and three
collapsed rows of what the brain passed. It now shows the rendered message by default, and the
Governor decision that chose this person and this action.

Ali, reviewing five real queued Explorer emails: *"I need a format that shows me what it will
actually look like"*, then *"include the decision details so we can understand why they choose
that email. They should be conditional formattically categorized. Everything needed to make the
decision should be there."*

| File | Change |
|---|---|
| `backend/src/services/explorerGrowth/drafts/explorerDecisionContext.ts` | NEW. Loads the Governor decision behind a queued row and projects it to the fields the screen renders. |
| `backend/src/routes/admin/mayaOutboundRoutes.ts` | Attaches `explorer_decision` beside the existing `explorer_snapshot`, settled independently so one absence cannot cost the other. |
| `frontend/src/services/mayaConsoleApi.ts` | `ExplorerDecisionContext` and its three row types, mirroring the backend. |
| `frontend/src/components/admin/agentDetailV2/OutboundBodyView.tsx` | NEW. Render / exact-bytes toggle. |
| `frontend/src/components/admin/agentDetailV2/ExplorerDecisionPanel.tsx` | NEW. The decision, conditionally formatted. |
| `frontend/src/components/admin/agentDetailV2/AgentOutboundTab.tsx` | Uses both; the file's own documented rule amended in place. |

## The rule this amends, and why that is not a quiet override

`AgentOutboundTab.tsx` carried a reasoned rule: the body is shown as source and never rendered,
because the review has to be of the bytes that leave, and because agent-composed content should
not become live markup in the admin app. `AgentOutboundTab.test.tsx` pinned it.

The second ground still holds and is still enforced. The first did not survive a real review.
Approving HTML nobody has seen rendered is not a stricter review than approving a rendered one,
it is a less informed one, and this screen is the last gate before a learner receives the message.

So the render goes into an iframe with `sandbox=""` and `srcDoc`, never
`dangerouslySetInnerHTML`. Empty sandbox means every capability withheld: no scripts, no
same-origin, no forms, no navigation, no popups. Links are inert in the preview and the screen
says so. The bytes view and the body hash stay one click away.

The existing test was amended rather than deleted, and now asserts the property it was really
protecting: the composed HTML must never become live markup in the admin document, and the exact
bytes must stay reachable.

## A bug the tests caught

`Number(null)` is `0`. The first version of `num()` turned an **unrecorded** score into a hard
zero, which the panel then painted amber as "no engagement signal" — stating as a fact about the
learner something that was really an absence in the data. Fixed in both layers: the loader returns
null, and the panel distinguishes a measured zero (amber, "no engagement signal") from a missing
one (info, "engagement not scored").

## Verification

- `backend` jest, `explorerDecisionContext.test.ts`: **16 passed**, including the tie-demotion
  rule, the null-column case, and a test that no un-projected column (lead id, enrollment id,
  asset `source_id`) can reach an admin response.
- `frontend` jest, `--testPathPattern=agentDetailV2`: **23 suites, 258 tests, all passed**,
  including the two new suites and the amended outbound-tab case.
- `backend` `tsc --noEmit`: **exit 0**.
- `frontend` `tsc --noEmit`: **not verified locally.** Corrected after first being written up here
  as dependency drift, which it was not.

  The run exited 2 with 9 parse errors inside `node_modules/@types/d3-dispatch/index.d.ts`, all on
  `const` type parameters (TypeScript 5.0+). The cause was the compiler, not the package:
  `frontend/node_modules` does not exist in this worktree, and must not (installing there prunes
  the main tree), so `npx tsc` resolved the **root** TypeScript 4.9.5 and read declarations written
  for 5.x. `frontend/package.json` pins `typescript: ^5.7.3`, and both lockfiles pin
  `@types/d3-dispatch` at the same 3.0.7 that is installed, so there is no drift to blame.

  The honest statement is that this gate has no local evidence. CI's Frontend typecheck job, which
  installs frontend dependencies and therefore runs 5.7.3, is the only authority for it.

  Worth keeping: a worktree with no `frontend/node_modules` silently typechecks the frontend with
  the backend's compiler, and reports version-skew parse errors that look like a broken dependency.

## Not done here

The nightly unattended render is still off (`EXPLORER_DRAFT_RENDER_ENABLED` unset), deliberately:
today's decision set was 1,356 against a 200-row render cap, so switching it on would queue 200
messages for approval rather than a pilot's worth.
