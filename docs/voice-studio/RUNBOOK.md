# Voice AI Studio: Runbook

One section per alert. The alert's description names its section. Alerts go through the shared alert service, which folds repeats of one open condition together. A test (services/voice/ops runbook test) fails if an alert has no section here, if a section has no alert, or if a section's drill does not raise its alert.

Source of truth: [MASTER_BUILD_PROMPT.md](MASTER_BUILD_PROMPT.md) (authorized test number redacted; it lives only in the prod env var `VOICE_TEST_ALLOWED_NUMBER`). Ticket ladder: [Basecamp list](https://app.basecamp.com/3945211/buckets/7463955/todolists/10542482938).

## How to look

- Voice log lines are JSON with `service` (voice-studio, voice-gateway or voice-postcall), `event`, `outcome`, `error_class` on failure, and `correlation_id` (the call id, or null when no call is known yet). Follow one call by its correlation_id.
- `voice_ops_metrics` is logged every five minutes while a direct engine is on, and for a day after its last call: volume, success and failure rate, retries, and latency percentiles per provider operation.
- Never paste a phone number, transcript or key into a ticket. Use the call id.
- Global kill switch: the existing launch safety switch. It blocks new dials, inbound agent answers and transfers. It does not hang up a live call.

## What is live today

The only outbound calls so far are Test Lab calls (`test_mode`). `call_failures`, `busy_no_answer`, `no_ringing` and `wrong_agent` leave test calls out, so they start working with the first live route (VS4.5), which must write `profile_version_id` on every call. Provider circuits, signature failures, silent audio, stuck and stalled calls, spend, opt-outs and handler failures cover test calls too. Engine B answer latency is not measured yet.

## Calls are accepted but never ring (`no_ringing`)

- **Detection:** Calls the carrier accepted with no ringing event within two minutes.
- **Containment:** Turn VOICE_STUDIO_ENABLED off if live; test calls: stop the run.
- **Diagnostics:** Twilio console call log for the CallSid (shown masked in Call Explorer); number status; caller-ID and geographic permission errors in voice_dispatch lines.
- **Remediation:** Fix the number or permission at the carrier, then place one test call.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Career Prep phone mock interviews (beta)

- **What it is:** a Career Prep pilot student clicks "Call me now"; Engine A calls the US number the student types, their profile phone or any other, and asks 3 to 5 questions from their interview (`services/voice/phoneMock/`). The first real (non-test) outbound path on the direct engine. The number is NOT verified (Ali, 2026-11-30: "We can use their phone on record or the one they give us. These are customers that are paying us"; no one-time code). What bounds it: 2 a day per student and per number, the daily cap, 10 minutes, the kill switch, and any number where someone said stop on one of our direct calls is refused for 30 days.
- **Switches:** `VOICE_STUDIO_ENABLED=true` and `VOICE_CAREER_PREP_MOCK_ENABLED=true` (both off by default); `VOICE_CAREER_PREP_MOCK_DAILY_CAP` (default 20) caps the day across all students. Turning either switch off hides the card and refuses new requests; calls in progress finish.
- **Limits:** Career Prep pilot students only (the existing allowlist); 2 a day per student (admitted under a lock, so simultaneous requests cannot exceed it) and per number; one in flight; 10 minutes; any time of day (exemption `requested`: the student asked for this call, so the gateway's call-hours window does not apply; Ali, 2026-11-29); a stop said on a mock blocks that student for 30 days; the kill switch stops it.
- **Data:** the number is copied from the enrollment into `voice_phone_mocks.phone_restricted` only for the dial and cleared right after the dial attempt, whatever happened; `sweepPhoneMocks` (every 5 minutes, even with voice off) fails and clears any request left waiting or dialing for 15 minutes. The transcript and coaching notes are the student's own, shown only to them, never copied into communication_logs, and purged after 30 days by the same sweep. No skill score or observation is written. Questions from the student's job description lose links and long digit runs before they are spoken.
- **Diagnostics:** `voice_phone_mock_dispatched`, `voice_phone_mock_refused` (with the gateway reason), `voice_phone_mock_coached`, `voice_phone_mock_coach_failed` log lines; `voice_phone_mocks.status` and `error_class`.

## Voicemail answers (answering-machine detection)

- **Setting:** `VOICE_MACHINE_DETECTION` = `record` (default: Twilio async detection is requested on every outbound call and its verdict is stored as the call's answeredBy; nothing else happens), `hangup` (a machine verdict ends the call through the carrier, one attempt) or `off` (not requested).
- **Why record is the default:** detection can misread a person, and hanging up on a real lead is worse than talking to a voicemail. Switch to `hangup` only after the owner has seen the share of machine verdicts on real calls.
- **Diagnostics:** `voice_machine_answered` (action recorded or hung_up) and `voice_machine_hangup_failed` log lines; the call's answeredBy in the call detail.
- **Not built yet:** leaving the assistant's voicemail message (captured from Synthflow per assistant, MIGRATION_MATRIX.md).

## Busy or no answer (`busy_no_answer`)

- **Detection:** 80% or more of at least five ended calls in an hour were busy or not answered.
- **Containment:** Pause the route (Numbers and Routing: disabled).
- **Diagnostics:** Time of day against the recipient time zone; ring timeout; whether the number is labeled as spam.
- **Remediation:** Change the hours or the number, then resume at a canary percentage.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Calls are failing (`call_failures`)

- **Detection:** 30% or more of at least five ended calls in an hour failed.
- **Containment:** Set the route to legacy, or turn VOICE_STUDIO_ENABLED off.
- **Diagnostics:** error_class by count in Call Explorer; voice_dispatch and voice_llm_turn_failed lines for the same correlation_id.
- **Remediation:** Fix the top error class; test call; resume.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Webhook signature errors (`webhook_signature`)

- **Detection:** Five or more signature failures in an hour, on webhooks or the WebSocket handshake.
- **Containment:** None needed for safety: unsigned requests are refused. Pause dialing, because results cannot arrive.
- **Diagnostics:** Was TWILIO_AUTH_TOKEN rotated? Does VOICE_PUBLIC_BASE_URL / VOICE_WS_BASE_URL match the address the carrier calls? One source address repeating is a probe, not an outage.
- **Remediation:** Owner sets the current token on the server; restart through deploy-prod.sh; test call.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Provider 429 or 5xx (`provider_circuit_open`)

- **Detection:** A circuit (twilio, anthropic, openai, openai_realtime) is not closed: half or more of at least five recent calls to it failed. Waiting too long for an answer counts as a failure; a caller hanging up or interrupting does not.
- **Containment:** Automatic: Engine A apologizes at once, Engine B and dials are refused. It re-tests itself after 60 seconds.
- **Diagnostics:** voice_circuit_changed lines; provider status page; quota and key validity (AuthError).
- **Remediation:** Nothing if it closes by itself. Quota or key: owner action. A restart re-tests at once.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Silent audio (`silent_audio`)

- **Detection:** A call answered for ten seconds or more ended with no AI session (a transfer is not counted). A call that dies within ten seconds is not caught here; look for voice_ws_upgrade_refused.
- **Containment:** Set the route to legacy.
- **Diagnostics:** Did the WebSocket upgrade arrive (voice_ws_upgrade_refused, voice_ws_setup_timeout)? Did the session start line appear? Engine B: did session.updated arrive?
- **Remediation:** Fix the address, flag or key it points to; test call on the same engine.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Interruption failures (`interruption_failures`)

- **Detection:** 20 or more rejected turn changes in an hour.
- **Containment:** Switch the route to the other engine.
- **Diagnostics:** voice_session_transition_rejected lines: from, on and reason for one correlation_id.
- **Remediation:** Reproduce with npm run voice:load -- --mock; fix; add the sequence as a test.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Wrong agent (`wrong_agent`)

- **Detection:** A live outbound direct-engine call in the last day ran without a published version.
- **Containment:** Turn VOICE_STUDIO_ENABLED off.
- **Diagnostics:** Call detail: version and route; route history; who applied the last route change.
- **Remediation:** Point the route at the right published version; contact the people called if the content was wrong.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Duplicate calls (`duplicate_calls`)

- **Detection:** A destination was dialed more than twice in ten minutes.
- **Containment:** Turn the global kill switch on.
- **Diagnostics:** Reservations for that destination hash: idempotency keys and paths. Two keys for one intent is the defect.
- **Remediation:** Fix the caller of the gateway; never delete reservations; resume with the global kill switch off.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Dials with an unknown outcome (`dispatch_unknown`)

- **Detection:** Any dial in the last day whose outcome is unknown.
- **Containment:** None: an unknown dial is never retried.
- **Diagnostics:** Ask the carrier for the CallSid or for calls created at that time.
- **Remediation:** Reconcile the row (voice:reconcile, VS4.5); never redial by hand.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Calls that never ended (`orphaned_sessions`)

- **Detection:** A call open for more than 70 minutes.
- **Containment:** Hang up at the carrier if it is really live.
- **Diagnostics:** Last event for the call; was there a deploy or restart at that time (voice_drain_finished forced count)?
- **Remediation:** Reconcile from the carrier status.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Live calls with no events (`stalled_events`)

- **Detection:** A live call with no event for five minutes.
- **Containment:** None.
- **Diagnostics:** Are status callbacks arriving at all (voice_status_ingested)? Then webhook_signature above.
- **Remediation:** Fix delivery; the reconcile sweep closes the calls.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Reservations stuck (`queue_stuck`)

- **Detection:** A reservation open two minutes past its lease.
- **Containment:** None: it only blocks that destination.
- **Diagnostics:** A process that died between reserve and dial (restart time).
- **Remediation:** It expires from the caps after 24 hours; reconcile sooner if it blocks a wanted call.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Runaway cost (`runaway_cost`)

- **Detection:** Voice spend in 24 hours reached the alert level.
- **Containment:** Turn the global kill switch on; hang up live calls.
- **Diagnostics:** Costs tab by provider; longest calls; tool loops (voice_tool_follow_up_limit).
- **Remediation:** Owner decides when to resume and at which cap.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Slow answers (`slow_turns`)

- **Detection:** 95th percentile time to first audio over 2.5 seconds across at least ten turns.
- **Containment:** Switch the route to the faster engine.
- **Diagnostics:** engine_a.turn latency in voice_ops_metrics (Engine A's model: VOICE_ENGINE_A_PROVIDER, OpenAI by default); tool time in the Trust Center timeline.
- **Remediation:** Smaller model or shorter prompt is an owner decision.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Many tool calls refused (`policy_failures`)

- **Detection:** Ten or more refused tool calls in an hour.
- **Containment:** Usually none: refusal is the control working.
- **Diagnostics:** Which tool and reason in the Trust Center. Many from one call is likely prompt injection.
- **Remediation:** Fix the version tool list, or leave it refused.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Opt-outs not recorded (`opt_out_pending`)

- **Detection:** An opt-out older than 15 minutes has no record.
- **Containment:** Turn the global kill switch on until it is recorded.
- **Diagnostics:** voice_caller_opt_out lines with error_class; database health.
- **Remediation:** The sweep retries every five minutes; confirm the unsubscribe event exists, then resume.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Call handlers failing (`handler_failures`)

- **Detection:** Any handler failure in the last hour.
- **Containment:** None: each failure ends only its own call.
- **Diagnostics:** voice_ws_handler_failed and voice_realtime_handler_failed error_class.
- **Remediation:** Fix the code path; add the input as a test.
- **Evidence:** call ids, the alert, the log lines and the test call that proved the fix, in the ticket.

## Privacy incident (reported by a person, not detected)

- **Detection:** someone reports that a number, name or conversation appeared where it should not. Nothing in voice logs or alerts is allowed to carry one, so there is no counter for it.
- **Containment:** turn the global kill switch on; take the page or export offline; do not delete evidence.
- **Diagnostics:** who could see it and for how long; which call ids; was it a log, an export or the repository (which is public)?
- **Remediation:** remove it at the source, rotate anything secret through the owner, and tell the owner the same day. The owner decides who is notified.
- **Evidence:** timeline, scope, what was removed and the test that now prevents it.

## Cory approved-list canary (VS4.6): switch on, check, switch off

What it does: on the paths in `VOICE_ROLLOUT_PATHS` (only `agent-tool`), a call to a lead on the route's approved list is placed by Engine A from our own Twilio line. Everyone else is skipped and never handed to Synthflow. The trigger is Maya: when a visitor whose lead record is on the list asks Maya in the site chat to call them, the call goes to Cory on our engine (one per person, purpose and day). Code: `backend/src/services/voice/rollout/rolloutDial.ts`.

**Status 2026-11-30: OFF.** It was switched on for about 10 minutes and switched off again after the production check failed. No call was placed. The route is disabled, `ENABLE_VOICE_CALLS=false`, and the `VOICE_ROLLOUT_*` settings stay set so `agent-tool` stays governed.

**Before switching on, all of these must be true (checked 2026-11-30: none was).** Without them Maya refuses before `rolloutDial` runs, so nothing rings, and an off-list test proves nothing about the list:
- Maya's `placeVoiceCall` capability is `live` (`resolveMayaMode`; it was `shadow`, `not_promoted`).
- Maya's agent record is enabled (`readAgentGate('Maya', 'place_ai_call')`; it was `agent_disabled`).
- Maya holds the `place_ai_call` tool (no agent did).

These are the known setup blockers, not every check. Each call must also use the phone number on the lead's record, pass the consent check, and be the first call to that visitor in 24 hours.

Each is a separate owner decision. Enabling Maya can affect more than calls, so assess that first. Also rehearse the emergency stop below before step 6.

**Before ANY restart-mode command below,** run this in `/opt/colaberry-accelerator`:
`grep -q 'DEPLOY_MODE" = "restart"' scripts/deploy-prod.sh && echo supported || echo STOP`
If it prints STOP, do not run the command. An older script ignores the mode and does a full pull, build and deploy instead. For switch-on, update the host with a normal deploy first. In an emergency, disable the route in the console, set `ENABLE_VOICE_CALLS=false` in `.env`, then run a normal `./scripts/deploy-prod.sh backend`. That can ship new code, and it is refused while main's newest image is missing. **A refusal may print no `FAILED` line:** if the output stops after `verifying published images match` and does not reach `all requested services are running`, treat it as refused. If it failed for another reason (such as modified files or a failed `git pull`), get engineering help, because waiting for an image will not help. Do not discard or stash changes on the host. If it is refused, run the support check again, because its `git pull` may have updated the script. If the check now prints `supported`, use the restart command in the emergency stop below (it can still apply pending `.env` and compose changes). Otherwise, retry once the image is published. Afterwards check `docker exec accelerator-backend printenv ENABLE_VOICE_CALLS`. Calls through `triggerVoiceCall` are not stopped until the running container shows `false`. **If it prints anything else or gives an error, the stop is not confirmed.** Treat calls as still allowed. Keep the route disabled and `.env` set to false, run the support check again, and follow the matching step. If it is still not confirmed, get engineering help. If there is no running container, do not start the old one.

**To stop only the Career Prep phone mock:** disabling the `agent-tool` route or setting `ENABLE_VOICE_CALLS=false` does not stop it. Set `VOICE_CAREER_PREP_MOCK_ENABLED=false` in `.env` and run the support check. If it prints `supported`, run `DEPLOY_MODE=restart EXPECT_ENV=VOICE_CAREER_PREP_MOCK_ENABLED=false ./scripts/deploy-prod.sh backend`. If it prints `STOP`, run `./scripts/deploy-prod.sh backend` without `EXPECT_ENV`; if that is refused, run the support check again and follow the matching step here (if it still prints `STOP`, retry once the image is published). The same warnings about new code and pending `.env` and compose changes apply. New mock calls are not stopped until `docker exec accelerator-backend printenv VOICE_CAREER_PREP_MOCK_ENABLED` prints `false`. If it prints anything else or gives an error, the stop is not confirmed. Treat mock calls as still allowed, keep the setting `false`, run the support check again and follow the matching step. If it is still not confirmed, get engineering help. The fallback's guidance on refused deploys applies here too. If there is no running container, do not start the old one. Calls already in progress are not confirmed to end.

**Switch on (each step is an owner approval; in this order). Run the commands in `/opt/colaberry-accelerator`, edit `.env` there, and make sure no other session edits `.env` or deploys until the final check is done:**
1. The owner approves the people list (lead ids). Each person has agreed to take a test call.
2. Publish Cory v1 in /admin/voice-studio (Agents).
3. Create the route in Numbers & Routing: path `agent-tool`, mode canary, audience = the approved `lead:<id>` refs, fallback none with `legacyFallback: false` (the code blocks Synthflow on this path either way; the setting makes the skip reason `legacy_fallback_off:...`), and **100 percent** so every approved person is included. A canary closed to Synthflow may use 1-100; any canary that can hand calls to Synthflow stays at 1-50 (owner decision 2026-11-30). Below 100, check which approved people fall inside the percent (the verifier prints each one's bucket): a person whose bucket is at or above the percent is skipped with `legacy_fallback_off:outside_canary`.
4. On the host, set `VOICE_ROLLOUT_ENABLED=true`, `VOICE_ROLLOUT_PATHS=agent-tool`, `VOICE_ROLLOUT_FROM_NUMBER_REF=test-line`, `VOICE_CALL_PATHS=agent-tool`, then run `DEPLOY_MODE=restart EXPECT_ENV=VOICE_CALL_PATHS=agent-tool ./scripts/deploy-prod.sh backend`. It checks `VOICE_CALL_PATHS` because step 5's config readback does not show it. Any other path on that list is outside the approved list and could reach Synthflow. `ENABLE_VOICE_CALLS` stays false.
5. Readback in the container: the voice config log or `redactedVoiceConfig` shows valid true, rolloutEnabled true, rolloutPaths exactly `["agent-tool"]` and rolloutFromNumberRef `test-line`. Also run `docker exec accelerator-backend printenv ENABLE_VOICE_CALLS VOICE_CALL_PATHS`: it must print exactly `false`, then `agent-tool`. If anything else shows, stop here. Repeat this whole step immediately before step 6.
6. Only then set `ENABLE_VOICE_CALLS=true` and run `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_VOICE_CALLS=true ./scripts/deploy-prod.sh backend`. That restart loads any newer `.env` edits too, so straight away repeat all of step 5, now expecting `true`, then `agent-tool`. If anything differs, use the emergency stop. **If the restart command fails, you lose the connection, or you cannot tell whether it worked, start the emergency stop at once:** it can fail after the new container has started with calls on, so do not assume they are still off. This check cannot undo a call placed before it.

**Check:** have one approved lead inside the percent ask Maya for a call: a voice_calls row with test_mode false, route set, lead set. Have a staff-controlled lead NOT on the list do the same: it is skipped with reason `legacy_fallback_off:outside_audience` (or `rollout_legacy_blocked:outside_audience`), with no Synthflow call id and no voice_calls row. Then `npm run voice:reconcile -- --dry-run`: 0 dispatch_unknown, 0 canary calls outside the list.

**Emergency stop, in this order:**
1. In the console (full admin), set the `agent-tool` route to `disabled`, then Validate and Apply. New canary calls stop right away (`route_disabled`), with no restart.
2. On the host, in `/opt/colaberry-accelerator`, set `ENABLE_VOICE_CALLS=false` in `.env`. Run the restart-mode check above, and only if it prints `supported`, run:
   `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_VOICE_CALLS=false ./scripts/deploy-prod.sh backend`
   If it prints `STOP`, use the fallback under "Before ANY restart-mode command below". The restart command recreates the backend from the image it is already running (no pull, no build, no new app code) and fails unless the container has the new value. It also applies every other pending `.env` change, and any committed compose file change the host pulled but never deployed (a refused normal deploy can leave one), so check both first if there is time. When the support check prints `supported`, do NOT use a plain `./scripts/deploy-prod.sh backend` here: it pulls main, and refuses to restart anything when main's newest commit has no image yet, which leaves calls ON while `.env` says off. If another deploy is running, the restart waits: up to 10 minutes for the lock, then up to 10 more for a compose `up` started outside the script. If either wait runs out it FAILS without restarting, so run it again. That is why the route comes first. **If it says there is no running container, do not start the old one:** it may still have calls ON. Keep `.env` set to false, and get engineering help to recreate the container.

**What step 2 stops, and what it does not:** `ENABLE_VOICE_CALLS` covers only calls placed through `triggerVoiceCall` (Synthflow included). It does NOT stop the Career Prep phone mock or Test Lab calls. Calls already in progress are not confirmed to end with any stop in this section.

**If a running image has no image record (deploy script from PR 4754 on):** a normal registry deploy checks every running image before it changes anything. If one has no record, it stops with `<service> is running <image>, which has NO image record. The emergency restart will fail for this service. Tell the owner now. Nothing was changed.` Tell the owner at once: restart mode (step 2) cannot work for that service, because it re-tags the running image by ID. If calls need to stop, the stops that do not need a restart stay the first action: step 1's route disable, then the global kill switch below with its warnings. Never start, continue or wait for a recovery instead of them. The recovery steps (`scripts/__tests__/lib/realdocker/recovery-blocks.md`, from PR 4754) need the owner's approval every time, for one named service and image. After any failed, disconnected or unclear deploy, do not tag or pull the earlier image by hand: that deletes its protected record.

**To stop all three kinds of new calls without the kill switch:**
1. In the console (full admin), set the `agent-tool` route to `disabled`, then Validate and Apply.
2. In `.env`, set `ENABLE_VOICE_CALLS=false`, `VOICE_CAREER_PREP_MOCK_ENABLED=false` and `VOICE_TEST_ENABLED=false`.
3. Run the support check. If it prints `supported`, run `DEPLOY_MODE=restart EXPECT_ENV=ENABLE_VOICE_CALLS=false ./scripts/deploy-prod.sh backend`. If it prints `STOP`, use the fallback under "Before ANY restart-mode command below". The warnings there and under "Emergency stop" still apply. `EXPECT_ENV` checks only `ENABLE_VOICE_CALLS`, so always do step 4.
4. Run `docker exec accelerator-backend printenv ENABLE_VOICE_CALLS VOICE_CAREER_PREP_MOCK_ENABLED VOICE_TEST_ENABLED`. It must print exactly three lines, all `false`. Anything else, including an error or a missing line, means the stop is not confirmed: treat calls as still allowed. Keep all three settings `false`, run the support check again and repeat steps 3 and 4 once. If it is still not confirmed, get engineering help. If there is no running container, do not start the old one.

These settings do not stop every inbound call. `VOICE_TEST_ENABLED=false` stops our agent from answering the test line, but a call to it can still be transferred to a staff member if `VOICE_STUDIO_ENABLED` is on, the line's fallback is `human_line`, a transfer number is set and staff are available. Other inbound lines are not covered by these settings: they follow `VOICE_STUDIO_ENABLED` and each line's own routing policy. When its flag is on, the global kill switch blocks new inbound agent answers and transfers. These checks also block them if they cannot read the flag. The live inbound setup has not been checked against this; check it, read-only, before relying on it.

**Global kill switch (wider, no restart).** It blocks new phone calls of all three kinds when its flag is on and can be read. **Do not wait for it:** do the stop above first, or have a second person do it at the same time. Until you can confirm the flag is on, treat calls as still allowed.

**Before activating, know this (code review, 2026-11-30; not tested live):**
- **It reaches beyond calls.** It also pauses active campaigns. Sends checked by `evaluateSend` are refused, Maya's capabilities resolve to off, and other code checks the flag too.
- **What happens to queued campaign messages depends on the version** (see "Which version is running?" below).
  - **Older version:** it can permanently lose them. A due message is cancelled, not delayed, if its campaign is paused or the flag blocks it. Turning the flag off does not restore those messages, campaigns or agents, or restart campaigns, and their previous state is not saved.
  - **Version with the stop guard** (the check below prints `checked`): due messages are HELD, not cancelled, and the campaigns it paused are recorded. Turning the flag off releases NOTHING on its own: a full admin previews and restores the held messages through `/api/admin/system/kill-switch/restore-preview` and `/restore` (API only, no page yet), paced at 30 an hour by default. Held messages expire 14 days after their original time. Agents are not re-enabled by the restore.
- **It is not a full communications stop.** Some senders do not check the flag. On the older version, some that do still send if they cannot read it. On the version with the stop guard, automated senders treat an unreadable flag as ON and hold, but `triggerVoiceCall`'s own read is still lenient and the senders listed as "not handled" in the release notes still do not check it.
- **It does not disable every agent that can contact people.** It disables only the categories in `OUTBOUND_AGENT_CATEGORIES`. On 2026-11-30 only one of the eight, `outbound` (8 enabled agents), matched any agents in production. Other categories, such as `openclaw`, `admissions` and `skool`, stay enabled, although the flag may still block some of what they do. Disable agents separately if they must stop. Whether to add categories is an open owner decision.

**To activate it (full admin):**

**Which version is running?** Run `docker exec accelerator-backend test -f dist/services/killSwitchRequest.js && echo checked || echo "not confirmed"`. `checked` means the running image contains the request check. It does not prove that every request is handled correctly. **If it prints anything else, or you cannot run it, assume the older behavior.** Do not delay the stop above to run this check.

1. Make sure nobody else is changing the switch. Someone turning it off at the same time can still leave it off.
2. Send `POST /api/admin/system/kill-switch` with the header `Content-Type: application/json` and the JSON body `{"activate": true, "reason": "<why>"}`. Send each field only once: if `activate` is repeated, only the last value counts, on any version. **On the older version, a missing JSON header can turn the switch OFF and return HTTP 200, even when the body is correct.** So can a missing `activate`, or `false`, `null`, `0` or `""`. Other values, including the strings `"true"` and `"false"`, can turn it ON if there is a reason. **On a version with the request check,** a missing header, or an `activate` value that is not exactly `true` or `false`, should get a 400 and change nothing. A clear `false` still turns the switch OFF. A 400 does not mean the switch is on. Use only the JSON value `true` here.
3. **Read the response body; do not rely on HTTP 200 alone:**
   - **200 with `success: true` and `active: true`:** the flag read as on at that moment, and the campaign and agent steps were confirmed. `failed_steps` can still list `set_flag` or a record step. This is not the final state, so go to step 4.
   - **200 with `active: false`:** the request turned the switch OFF. Check the header and body, including for a repeated `activate`, before sending it again.
   - **500 with `failed_steps`, even an empty list:** activation is not fully confirmed. Read `active` and `failed_steps`. `active: true` means the flag read as on, but a campaign or agent step was not confirmed. `active: false` means it read as off. `active: null` means it could not be read, so do not assume it is on. A listed step failed or was **not confirmed** in time; a database commit already under way at the deadline may still take effect.
   - **500 or a proxy error without `failed_steps`:** nothing is confirmed. It can come from an older backend, an unexpected error, a proxy timeout, or JSON that could not be read (such as invalid JSON, a body over 5 MB or an unsupported character set). If the JSON could not be read, the request changed nothing, but this response alone cannot prove that was the cause. On a backend without the 2026-11-30 activation fix, the flag may already be on and campaigns paused, but outbound agents stay enabled.
   - **Anything else, such as 400, 401, 403 or 404:** activation is not confirmed. With the request check, a 400 that says "Nothing was changed" means this request changed nothing. It does not show whether the switch is on. On an older version, a 400 can mean the reason is missing.
4. Check with `GET /api/admin/system/kill-switch`. `active: true` means it was on at that moment. `active: false` means it is off **or** could not be read: treat it as OFF. GET cannot tell those two apart, so it cannot settle an `active: null` from activation. Any other response confirms nothing.
5. If activation is not fully confirmed, or GET does not say `active: true`, complete the stop above if you have not already. Check the header and body, then send the activation again **once** and repeat steps 3 and 4. If it is still not confirmed, get engineering help and treat calls as still allowed unless the stop above is confirmed. Do not keep retrying.

**How activation works:** setting the flag, pausing campaigns and disabling agents start together, each in its own transaction, so one that fails or hangs does not hold back the others. Each step has a database time limit and an 8 second deadline, and the function is designed to answer within about 25 seconds. **A stuck database connection can keep its row locks and its place in the pool.** Activating again (with the correct header and body) is still safe, but the affected step may keep failing until that connection clears.

To stop only the phone mock, follow "To stop only the Career Prep phone mock" above.

Do NOT use `VOICE_ROLLOUT_ENABLED=false` as a stop while `ENABLE_VOICE_CALLS=true`: it hands the `agent-tool` path back to Synthflow for everyone. `voice:rollback` sets the route to legacy mode; with this route that stops calls rather than moving them to Synthflow.

**Skip reasons you will see in the logs (`voice_rollout_skipped`):** `rollout_required` (a caller that passes no lead), `rollout_test_mode`, `rollout_phone_mismatch`, `rollout_config_invalid` (a voice setting or the path list is wrong: with a malformed path list EVERY outbound AI call is skipped), `rollout_legacy_blocked:<why>`, `legacy_fallback_off:<why>`, `rollout_mode_not_canary:<mode>`, `rollout_unavailable`.

**Handoff test steps (no developer needed, once every item under "Before switching on" is true):**
1. In /admin/voice-studio, open Numbers & Routing and confirm the `agent-tool` route shows canary with your approved people.
2. One approved person opens the site chat, signed in as their own lead record, and asks Maya to call them. Their phone rings and Cory says it is an AI.
3. A staff member who is NOT on the list does the same. Nothing rings, and Maya says no call was placed.
4. Open Call Explorer: only the first call is there, marked live, not test.
5. If anything looks wrong, disable the `agent-tool` route first, then follow the rest of the emergency stop above.
