# CC-20261109-k2w7 — the approval screen links to the person, and stops lying about plain text

Date: 2026-12-04

## What changed

Ali, reviewing the live approval queue: *"I would like to have a link to their 360 profile and
have a link where I can open up another read only tab of their account."* And, looking at a
rendered message that had collapsed into one run-on paragraph: *"what's up with this"*.

Three changes, one PR.

| File | Change |
|---|---|
| `backend/src/services/maya/recipientEnrollment.ts` | NEW. Resolves a `recipient_ref` to the enrollment an admin could open read-only, or null when there is none. |
| `backend/src/routes/admin/mayaOutboundRoutes.ts` | Exposes `enrollment_id` on the detail response, settled with its own catch. |
| `frontend/src/components/admin/agentDetailV2/recipientRef.ts` | NEW. `recipient_ref` to a 360 path, via the existing `personPath` helper. |
| `frontend/src/components/admin/agentDetailV2/RecipientLinks.tsx` | NEW. The two links, each absent-capable. |
| `frontend/src/components/admin/agentDetailV2/OutboundBodyView.tsx` | Plain-text bodies render with their line breaks kept. |
| `frontend/src/components/admin/agentDetailV2/AgentOutboundTab.tsx` | Recipient name in the queue links to the 360; the open message carries both links. |
| `frontend/src/services/mayaConsoleApi.ts` | `enrollment_id` on the detail type. |

## The render bug this fixes, and why it mattered

The preview dropped every email body into the sandboxed frame as HTML, on the assumption that
`channel === 'email'` implies HTML. It does not: `maya_email:explorer_welcome` composes PLAIN
TEXT. HTML collapses newlines, so that message rendered as a single run-on paragraph with the
signature and the unsubscribe URL swept inline.

That is worse than ugly. This pane exists so a reviewer can see what the recipient will receive,
and it was showing them something else. Plain-text bodies now render inside a `<pre>` with
`white-space: pre-wrap`, HTML-escaped first so a body containing `<` cannot become live markup on
the way in, and the screen says the message is plain text.

The sandbox is untouched: still `sandbox=""`, still `srcDoc`, still no `dangerouslySetInnerHTML`.

## The read-only account view: reused, not rebuilt

`/portal/view-as` already exists. Its token is minted per click by
`GET /api/admin/accelerator/enrollments/:id/view-as-token`, carries `read_only: true` and
`impersonated_by`, and `participantAuth.ts` refuses every non-GET in that session with a 403.
The session is tab-scoped `sessionStorage`, so viewing an account does not disturb the admin's
own login — which matters here, because the reviewer is mid-decision on a real send.

No URL is built client-side and no second mint path was added. The only gap was an identifier:
the mint takes an enrollment id, the approval row holds a `recipient_ref`. That lookup is the
whole of the new backend module.

## Why so much of this is "render nothing"

`recipient_ref` carries six shapes — `enrollment:`, `lead:`, `org_member:`, `visitor:`, `email:`,
and at least one literal that is not a ref at all (`owner-ali`). Only three resolve to a 360, and
most Explorers are leads who never enrolled, so there is frequently no account to open. Both
links degrade to a plain muted sentence rather than a disabled control, because a disabled button
sends a reviewer hunting for a permission that does not exist.

Measured against production on 2026-12-04: of the six recipients in the queue, five had an active
enrollment with the portal enabled, and one (a welcome message addressed to Ali himself) had none.
The FK and the email match agreed on every one, so `enrollments.lead_id` is reliably backfilled
and the email fallback currently changes nothing. It is there so an unbackfilled row degrades to
"found by email" rather than to "no account".

## Verification

- `backend` jest, `recipientEnrollment.test.ts`: **17 passed, 1 suite passed**, including a
  CONTROL case — without it, every "returns null" assertion would pass against a function that
  always returns null.
- `backend` jest, `src/services/maya` + `src/services/explorerGrowth/drafts` + `src/routes/admin`:
  **214 suites passed**, 3545 tests, 1 skipped.
- `backend` `tsc --noEmit`: **exit 0**, and proven to be reading the new file by planting
  `const CONTROL_PLANTED_ERROR: number = '...'`, confirming `recipientEnrollment.ts(44,7) error
  TS2322`, then removing it and re-running clean.
- `backend` `tsc --noEmit` WITHOUT the heap flag: exits **134 with zero diagnostics**. That is an
  OOM, not a pass, and it is indistinguishable from success on a quick read. Use
  `NODE_OPTIONS=--max-old-space-size=8192`.
- `frontend`: **not verifiable in this worktree.** It has no `frontend/node_modules` and must not
  (installing there prunes the main tree), so `npx jest` resolves the root Jest, which cannot
  transform these files — all 24 agentDetailV2 suites fail to parse before running a single test.
  CI runs `react-scripts test` from `frontend` and is the only authority for the frontend suites
  and the frontend typecheck. A new suite, `recipientRef.test.ts`, is included for it to run.

## Not done here

The `explorer_welcome` path still bypasses the governed composer. This PR makes its output render
honestly; it does not route it through the composer.
