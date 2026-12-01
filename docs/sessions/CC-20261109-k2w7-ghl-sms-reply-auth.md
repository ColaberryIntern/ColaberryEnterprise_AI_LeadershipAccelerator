# CC-20261109-k2w7 — Close the open GHL SMS reply webhook

- [x] Put a shared secret in front of `POST /api/webhook/ghl/sms-reply`, before every side effect
  - Date: 2026-11-30
  - Session: CC-20261109-k2w7
  - What changed: new `backend/src/services/ghlWebhookAuth.ts` (constant-time token check accepting `X-Webhook-Token` or `?token=`, enforced only when a token is configured); `GHL_WEBHOOK_TOKEN` added to `env.ts`; `handleGhlSmsReply` rejects with 401 before the lead lookup, the opt-out, the model call, the send and the activity write, and logs `webhook_auth_unenforced` on every request while no token is set.
  - Verification: **27 tests across 2 new suites pass.** Six mutations, each killed, with a green control run before and after and the tree clean at the end. `tsc --noEmit` reported only a planted control error, then 0 problems. Test-file typecheck baseline matched exactly in both directions (399 errors / 140 files). The full backend suite (`jest -c jest.ci.config.ts --ci`) ran 58,202 tests; the 5 remaining failures were reproduced identically on clean `origin/main` (`27c192993`), so they are pre-existing. All eleven steps of the secret-scan/lint CI job pass, and the static security scan reports nothing in these files.
  - Notes: the auth posture deliberately differs from the voice call-completion webhook's guard, and the reason is operational rather than aesthetic. See below.

## What the route actually was

Not a missing-auth ticket of the ordinary kind. The handler behind that path is a
send primitive and an opt-out primitive. Given a `contactId` matching a lead's
`ghl_contact_id` and a `message`, an unauthenticated caller could:

| Effect | Where |
|---|---|
| Have their own text interpolated into the model prompt, and the output pushed to GHL as an **SMS to a real lead** | `ghlWebhookController.ts` → `generateMessage` → `sendSmsViaGhl` |
| **Permanently suppress a real lead** by including a STOP keyword | → `processOptOut` |
| Spend model tokens on every request | → `generateMessage` |

The only thing standing in the way was `checkLeadSendable`, which gates
suppression, not identity. The route is on the public webhook router with no
middleware, as its neighbour's own audit comment records that neighbour once was.

## Why this one does not fail closed

The guard under `services/voice/` for the call-completion webhook fails closed:
with no token configured, production refuses everything. It can afford that
because **we** build that webhook's URL in our own code and append the token, so
setting the environment variable is sufficient on its own.

Nothing of the sort is true here. This webhook's URL lives in a GoHighLevel
workflow, in a sub-account we do not administer and cannot edit from this repo.
Failing closed would take the live inbound reply path down the moment it
deployed, and keep it down until somebody edited a third party's workflow, which
is a worse outcome than the status quo and would be caused by the very change
meant to improve it.

So enforcement is keyed on the token being configured, and switching it on is two
steps **in this order**:

1. The GHL workflow sends the shared secret, preferably as `X-Webhook-Token` and
   otherwise as `?token=`.
2. `GHL_WEBHOOK_TOKEN` is set to the same value on the production backend.

Until step 2 the route behaves exactly as it does today, and every request logs
`webhook_auth_unenforced` so the open state is visible rather than silent. **The
code change alone therefore closes nothing in production.** It is the mechanism;
the switch is a production environment change and belongs to the owner.

A header is preferred over the query string because a secret in a query string is
written to every access and proxy log it passes through. Both are accepted
because a GHL workflow step may only offer a URL field, and being unable to send
a header should not be a reason to leave the route open.

## The mutations

| Mutation | Result |
|---|---|
| `ghlWebhookTokenOk` always returns true | 9 tests fail |
| Unconfigured becomes fail-closed | 4 tests fail |
| Length guard removed, so `timingSafeEqual` throws on a short guess | 7 tests fail |
| Delete the `return` after the 401, so the handler carries on | 4 tests fail |
| Log the presented token in the rejection line | 1 test fails |
| Stop reading the header, query string only | 4 tests fail |

Two of these did not apply on the first attempt and that is worth recording. The
`no return` mutation appended a comment but left the `return;` on the next line
intact, so it was a semantic no-op whose survival meant nothing, and its grep
control had only proved that text changed rather than that behaviour had. The
corrected control asserts the `return;` count drops by one. The `header` mutation
never matched its pattern, and then needed `\r?\n` because this worktree is CRLF.
A surviving mutation is a question, not a pass.

## What the full suite caught that targeted runs could not

`voiceInventorySnapshot` passed on `main` and failed here. `voiceInventory` pulls
any file whose path contains `webhook` into the AI-voice inventory as soon as its
text mentions the voice vendor, and both new files sit on such a path and named
the sibling module in a comment. The drift was INGEST 3 → 5, MENTION 150 → 149:
an SMS auth guard filed under voice call ingestion, inside a generated artifact
whose stated job is to list every file that touches AI voice calls, and which
exists so that a new caller is noticed before it bypasses the gateway.

Regenerating the snapshot is what the failing test literally asks for. Rewording
the two comments is the smaller change: it leaves a governed generated artifact
byte-identical, keeps the inventory truthful, and costs only that one module is
described rather than named. The absence of the name is itself commented, so it
does not get helpfully restored. `env.ts` still names it, because its path has no
`webhook` and `GHL_WEBHOOK_TOKEN` does not match the inventory's env-var pattern,
so its CONFIG role cannot shift. Verified in both directions.

## Pre-existing failures, named so they are not mistaken for this change

Reproduced identically on clean `origin/main` at `27c192993`:
`mountLearnerPortalRoutes`, `generateReeseBehaviourInventory`,
`generateReeseToolInventory`, `morningFiveScheduleDoc`,
`releaseDocumentCurrency`. The first four are CRLF artifacts of a Windows
worktree (regexes expecting `\n`, byte-identical checks differing only in line
endings); `releaseDocumentCurrency` reports that `release-packet-l81.md`'s
declared head SHA is not an ancestor of HEAD. None are touched here.

## Still open on this workstream

- **The switch-on itself**, both steps above. Nothing is closed in production
  until step 2. Step 1 is Kes's; a note asking her the one question that decides
  header versus query string is drafted and waiting on Ali's approval to send.
- Kes's per-channel pause rule, still blocked on her re-push: `caller` is NULL on
  all 1,300 rows, so the rule as specified would match nothing and release every
  paused person instead of refining the pause.
- Nothing reads `last_call_reached`, `last_call_outcome` or `last_call_caller`.
- ~~The Journey Governor has written nothing since 2026-09-02~~ **SWITCHED ON
  2026-11-30**, on Ali's explicit approval. `EXPLORER_JOURNEY_GOVERNOR_ENABLED=true`
  appended to `/opt/colaberry-accelerator/.env` (line 373, backup
  `.env.bak-governor-on-20261130221824`). No code changed and no deploy was run
  for it: another session's deploy of `faf7179f6` recreated the backend at
  22:19 UTC and picked the line up, so it cost no extra downtime.

  Verified by asking the running container's own gate rather than by reading the
  env var: `isExplorerFeatureEnabled('journeyGovernor')` returns true, and
  `sms`, `autoDial`, `aliOutreach`, `commercial`, `inAppNudge` and `draftRender`
  all return false, so the decision engine is on and no send path is. Enabled
  features are exactly `signalIngest`, `journeyIntelligence`, `journeyGovernor`.

  **What it does NOT mean.** The flag does not make rows appear. The Governor is
  step two of `explorerNightlySequence`. Rows are `executed: false`; nothing is
  enqueued and nothing is sent.

  **AND IT DID NOT RUN. Measured 2026-12-01 03:33 UTC, the same night.** The
  sequence fired at 03:20 UTC, scored 29 of 1,302 profiles in 107 seconds, and
  then the backend was redeployed: container restart at 03:21:47 UTC. Per the
  sequence's own documented failure mode a restart mid-sequence abandons the
  remaining steps with no retry, so `ExplorerGovernorDecide` never ran on the
  first night it had ever been enabled. `explorer_journey_decisions` is still
  612 rows, newest 2026-09-02, and `ExplorerProfileRecompute` is stranded at
  `status='running'` with `last_run_at` of 2026-11-29 for the second night
  running. The night before had the same shape: 114 of 1,302 scored, six deploys
  inside the window.

  The cause is the clock, not the flag. 03:20 UTC is 9:20 PM Central, the middle
  of the working evening, and the box took 134 registry deploys in seven days.
  Counting them by UTC hour gives one unbroken quiet band, 06:00 to 10:59 UTC
  with zero deploys, against 9 in the 03:00 hour. Moving the sequence to
  07:20 UTC is a separate change on `workstream/explorer-nightly-deploy-window`.
  **So the switch-on is correct and currently inert**, and will stay inert until
  that lands and deploys.

  Three things measured at switch-on that were not true in September:
  - `explorer_journey_profiles` is now **1,302** rows, all scored, so a run
    writes roughly 1,302 decisions, not the 153 the August runs wrote.
  - All three nightly agents are `enabled`, none paused, and
    `system_kill_switch` is `false`, so no other lock was holding it.
  - `ExplorerProfileRecompute` is stuck at `status='running'` with
    `last_run_at` of 2026-11-29 04:36 UTC, while 115 profiles were scored at
    03:00 UTC on 11-30. That reads as a run that died partway and left the
    status behind. It does **not** block tonight: `agentControlDecision` only
    refuses `enabled: false` or `status: 'paused'`. Flagged, not fixed, and not
    this tab's.
