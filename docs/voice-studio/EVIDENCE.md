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
| 2026-11-30 | VS3.8 | 97c5d6549 (deployed) | console Test call on Cory v1 (conversation relay); read-only queries of voice_calls, voice_tool_runs, voice_turns, voice_usage, booking tables; Trust Center timeline through trustTimeline.buildTimeline | 0 | session log (no transcript: test calls keep none) | LIVE-03 full Cory task: completed in 67 s; admissions_knowledge then next_open_strategy_slots, both allowed and completed; 6 caller + 6 agent turns; OpenAI 4,161 input + 220 output tokens measured; 0 strategy_calls or appointments written; asked to book, Cory said the team would reach out (owner heard it); opt-out marked caller_opt_out on this test call only, no lead. Call c3c6f307 |

## LIVE-01 to LIVE-03 (M2, 2026-11-29): what is and is not proven

- Proven on real calls: both engines answer, disclose the AI in the greeting, hold a conversation and end cleanly; the 3-attempt cap, 180 s cap and single allowed destination held; total carrier cost 0.042 USD for 114 s.
- Proven without a call: Engine A picks the calendar tool and answers from the real calendar.
- Not yet proven on a live call: a barge-in (none was recorded), a tool use, and Engine B under the call meter. Twilio answered_by is empty on all three (answering-machine detection is off), so human answer rests on the owner's own feedback.
- Model cost: measured as tokens on LIVE-03 only; unpriced until a dated official rate card (COST_MODEL.md).

## VS4.4 grade (rubric frozen in f4194a884 and scenarios in bf2047841, before any result)

Every version keeps its results. Each version change and its reason is written in backend/src/services/voice/grading/rubric.ts; weights, thresholds and gates never changed.

| Date | Rubric | Engine | Scenarios | Total | Hard gates | Result |
|---|---|---|---|---|---|---|
| 2026-11-29 | vs4.4-r1 | Engine A (Relay + gpt-4o) | 32 | 100 | noInventedFact FAILED | FAIL. Gate failure was the checker: a date repeated from the previous turn's lookup |
| 2026-11-29 | vs4.4-r1 | Engine B (Realtime, text mode) | 32 | 95.61 | noInventedFact FAILED | FAIL. Gate failure was the checker: a date repeated from the previous turn's lookup |
| 2026-11-29 | vs4.4-r2 | Engine A (Relay + gpt-4o) | 32 | 99.02 | all passed | PASS. Superseded: two caller lines used a word the repository copy guard bans |
| 2026-11-29 | vs4.4-r2 | Engine B (Realtime, text mode) | 32 | 95.12 | all passed | PASS. Superseded: two caller lines used a word the repository copy guard bans |
| 2026-11-29 | vs4.4-r3 | Engine A (Relay + gpt-4o) | 32 | 99.02 | noInventedFact FAILED | FAIL. Gate failure was the checker: the verb "may" read as the month |
| 2026-11-29 | vs4.4-r3 | Engine B (Realtime, text mode) | 32 | 94.63 | all passed | PASS |
| 2026-11-29 | vs4.4-r4 | Engine A (Relay + gpt-4o) | 32 | 99.02 | all passed | PASS. Current |
| 2026-11-29 | vs4.4-r4 | Engine B (Realtime, text mode) | 32 | 95.61 | all passed | PASS. Current. Finding: 9 of 41 replies run past 3 sentences or 60 words |

Synthetic lifecycle and safety suite: 511 of 511 cases passed (25 suites; 15 database tests skipped without Postgres). No model judges a model: every check is a fixed pattern. Engine B runs in text mode, so its voice and audio barge-in are graded only by the live calls.

Raw result files, re-hashed by `cd backend && npm run voice:grade -- --verify-raw ../docs/voice-studio/EVIDENCE.md` (paths are repo-relative; line endings normalized):

- raw: `docs/voice-studio/grading/synthetic.json` sha256:08f19b32013673a2701ae9bbd0ea456eba2b9ed14d1aabc03b3307e1c823190c
- raw: `docs/voice-studio/grading/r1-scenarios-relay.json` sha256:0dd5b78ba918abea20726720e7b58bfd0c182259b077a578b561d244e819719d
- raw: `docs/voice-studio/grading/r1-scenarios-realtime.json` sha256:832fc58ff333ccf26929ea3adbb2f0ac418c0c53e5b54b5536dbb48d0de5b3d2
- raw: `docs/voice-studio/grading/r1-grade.json` sha256:5687bdf9fc882a4d3a2503dca9e5170d3a4a104312971e339cd4ec37da4b84e8
- raw: `docs/voice-studio/grading/r2-scenarios-relay.json` sha256:443525c0c1ea6c607ced0a4b8e0085145f61b30e9ff87c85e3dad4edc640315c
- raw: `docs/voice-studio/grading/r2-scenarios-realtime.json` sha256:3f92538ed54fdf3a6215d790fd182ecef810b81a7bec574216b047d24eefabd2
- raw: `docs/voice-studio/grading/r2-grade.json` sha256:a1b87bb404efa16478bc7e3e106f9faef9d7aabb4684e542f9d4c00566f8a30c
- raw: `docs/voice-studio/grading/r3-scenarios-relay.json` sha256:d5c534a5979b2343876b2fd96c731af66a2a3d8f688c82c22919ceecaf6f6f8e
- raw: `docs/voice-studio/grading/r3-scenarios-realtime.json` sha256:424a6a66e871848eab2cf01d99824ef5c106be721a841b3a6529f7fc8015dcac
- raw: `docs/voice-studio/grading/r3-grade.json` sha256:36ad9c9110ecafb002fadae8893a1197cfe30a1a561af72274e62d0736c1c900
- raw: `docs/voice-studio/grading/r4-scenarios-relay.json` sha256:205e8d285d27211eb7c85816c171026e27daf8b2edcc55642f339c89c03d1862
- raw: `docs/voice-studio/grading/r4-scenarios-realtime.json` sha256:4aa48324fff05c39a5ed02e285a2e4517b44999ea7485636a0b76c7c9f2f19a1
- raw: `docs/voice-studio/grading/r4-grade.json` sha256:7cb0ee87f4585a1e883cb9b6454edc53f3f1fd0a3811cd680e14a6ab90ff73db
