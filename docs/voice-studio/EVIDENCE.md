# Voice AI Studio: Evidence manifest

One row per verified claim: date, ticket, commit, command, exit code, artifact path (sanitized). Provider IDs are restricted and referenced by redacted ID only.

Source of truth: [MASTER_BUILD_PROMPT.md](MASTER_BUILD_PROMPT.md) (authorized test number redacted; it lives only in the prod env var `VOICE_TEST_ALLOWED_NUMBER`). Ticket ladder: [Basecamp list](https://app.basecamp.com/3945211/buckets/7463955/todolists/10542482938). Status words: NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, PASS, FAIL, BLOCKED, APPROVAL_REQUIRED, RETIRED.

| Date | Ticket | Commit | Command | Exit | Artifact | Result |
|---|---|---|---|---|---|---|
| 2026-11-24 | VS0.1 | 89e6bf3bb (baseline) | jest --ci, 21 voice suites (synthflow, voiceCall, voiceDial, agentCallTool, callbackRequest, communicationSafety, consentGateSmsVoice, mayaVoiceTool, mayaSmsVoice, explorerVoiceEligibility, schedulerVoiceCountdown) | 0 | local log | Baseline: 21/21 suites, 327/327 tests PASS. Any later failure in these suites is a regression, not pre-existing. |
| 2026-11-25 | VS3.8 | c5ed9c441 | loop-production-verifier | PASS | deployment log | Phase 3 live and switched off; cycle 1 failed only the rollback note, cycle 2 10/10 |
| 2026-11-25 | VS4.1 | 7eb2908b2 | npm run voice:load -- --mock; verifier | 0 | vs41-load.json (local) | PASS 11/12; 100 concurrent synthetic callers, 0 leaks |
| 2026-11-25 | VS4.2 | 8377775e1 | jest voice/security and voice integration tier; verifier attempt 2 | 0 | verifier report | PASS 11/12 |
| 2026-11-25 | VS4.3 | 218c34a47 | jest voice/ops and drills on Postgres; verifier attempt 2 | 0 | RUNBOOK.md | PASS 11/12 |
| 2026-11-25 | VS4.5 | 008d56296 | rollout integration 27/27; npm run voice:rollback:drill; verifier attempt 3 | 0 | ROLLBACK_DRILL.md | PASS 11/12 |
| 2026-11-29 | VS2.7 | d9dd41a0a / 4c330fbda (deployed) | voice:preflight --mode test; voice:test:live --run live-20261129 --engine relay --script live-01 | 0 | restricted: prod host /root/voice-evidence/live-20261129.json | LIVE-01 Engine A (OpenAI gpt-4o): answered, completed, 43 s, Twilio 0.014 USD; 4 replies, first text p50 558 ms / p95 769 ms; owner: "voice was fine". Call bbe0c32d |
| 2026-11-29 | VS2.7 | 4c330fbda (deployed) | voice:test:live --run live-20261129 --engine realtime --script live-02 | 0 | same restricted file | LIVE-02 Engine B (OpenAI Realtime): answered, completed, 42 s, Twilio 0.014 USD; one benign cancel race logged (fixed in 66a6c21d7); owner: no audible difference from Engine A. Call f56f2abf |
| 2026-11-29 | VS2.7 | 66a6c21d7 (deployed) | voice:test:live --run live-20261129 --engine relay --script live-01 (attempt 3 of 3) | 0 | same restricted file | LIVE-03 Engine A with the call meter: answered, completed, 29 s, Twilio 0.014 USD; 3 caller + 3 agent turns, time to first word 527 / 854 / 673 ms; OpenAI 1,313 input + 75 output tokens (unpriced). Call f87e77f9 |
| 2026-11-29 | VS2.7 | 66a6c21d7 (deployed) | one-off, no call: real Engine A model + real tool list and policy + real read-only calendar, caller line "When can I book a strategy call with your team?" | 0 | session log | The model chose next_open_strategy_slots unprompted (1.35 s), the lookup succeeded, and it answered with three real Central Time slots (0.89 s). Not exercised on a live call: the owner did not ask about booking |

## LIVE-01 to LIVE-03 (M2, 2026-11-29): what is and is not proven

- Proven on real calls: both engines answer, disclose the AI in the greeting, hold a conversation and end cleanly; the 3-attempt cap, 180 s cap and single allowed destination held; total carrier cost 0.042 USD for 114 s.
- Proven without a call: Engine A picks the calendar tool and answers from the real calendar.
- Not yet proven on a live call: a barge-in (none was recorded), a tool use, and Engine B under the call meter. Twilio answered_by is empty on all three (answering-machine detection is off), so human answer rests on the owner's own feedback.
- Model cost: measured as tokens on LIVE-03 only; unpriced until a dated official rate card (COST_MODEL.md).
