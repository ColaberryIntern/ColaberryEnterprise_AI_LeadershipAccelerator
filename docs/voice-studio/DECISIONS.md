# Voice AI Studio: Decisions

Dated decisions, vendor facts (with URL and read date), and Ali's milestone answers.

Source of truth: [MASTER_BUILD_PROMPT.md](MASTER_BUILD_PROMPT.md) (authorized test number redacted; it lives only in the prod env var `VOICE_TEST_ALLOWED_NUMBER`). Ticket ladder: [Basecamp list](https://app.basecamp.com/3945211/buckets/7463955/todolists/10542482938). Status words: NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, PASS, FAIL, BLOCKED, APPROVAL_REQUIRED, RETIRED.

- 2026-11-24: Ladder built as Basecamp list 10542482938 (47 tickets, 6 phases, M0-M6). One PR + one deploy per phase (Ali).
- 2026-11-24: Baseline commit origin/main 89e6bf3bb (same snapshot the directive cites).
- 2026-11-24: DECIDED (M0 Q1 A, Ali): this build supersedes the 2026-11-23 plan to route agent calls via Kes's shared GHL voice agent; the GHL agent stays only as a fallback.
- 2026-11-24: Ali authorized a 5th plan-audit cycle after 4 FAILs; cycle 5 scored 18/20 PASS.
- 2026-11-24: READINESS.md: our Twilio account is Full/active with 69 voice-capable numbers; 9 have no real inbound voice route, so testing likely needs no purchase (choice is M0's).
- 2026-11-24: M0 answered by Ali ("Q1 A, Q2 A, Q3 A, Q4 A, Q5 A", against the updated questions in the 16:11 UTC ticket comment, which replaced the description's four):
  - Q2 A: Ali puts the keys into the prod env, never in chat. Found: OPENAI_API_KEY already exists in the backend env (Engine B uses it). No Anthropic key exists anywhere on the host, so Engine A's Claude brain needs ANTHROPIC_API_KEY added before LIVE-01. ElevenLabs voices are served by Twilio inside ConversationRelay, so no separate ElevenLabs key is needed (vendor facts below).
  - Q3 A: reuse one idle Twilio number we already own ($0, no purchase). The number is chosen in VS2.1 from the 9 idle numbers and held in env, never in git.
  - Q4 A: done 2026-11-24. Claude set VOICE_TEST_ALLOWED_NUMBER in the prod host .env (backup .env.bak-20261124-voicetestnumber). It loads at the next backend recreate; VOICE_TEST_ENABLED stays false until VS2.6.
  - Q5 A: one small separate PR moves the 2 live values to env vars and the fixtures to reserved 555 numbers. Historical PROGRESS.md and session-log lines are left as written.
- 2026-11-28: DECIDED (Ali): keep Twilio as the carrier (the 69 owned numbers stay; only TWILIO_AUTH_TOKEN is missing in production, and Twilio signs every request with it). Engine A's model moves from Claude to OpenAI on the existing OPENAI_API_KEY: VOICE_ENGINE_A_PROVIDER=openai (the default), model gpt-4o (the repository's established OpenAI chat model) unless VOICE_ENGINE_A_MODEL says otherwise. Claude stays available as VOICE_ENGINE_A_PROVIDER=anthropic. No Anthropic key is needed.
- 2026-11-29: DECIDED (Ali, "I'll go with all your recommendations"): (1) imported Synthflow call history is kept 90 days from the import (voice:history import --retention-days 90), then purged; (2) M3 live-quality thresholds approved as proposed: at least 5 calls in the window, at least 60% answered, at most 5% failed, p95 time to first output at most 1.5 s, at most 3,000 model tokens per agent turn (LIVE_THRESHOLDS in grading/liveWindow.ts). NOT covered by this decision and still open: the M3 canary audience, M1 (consent and recording before any non-test traffic), the per-assistant moves (M4) and the cutover (M5). Answering-machine detection stays in record mode until the owner has seen real machine-verdict rates.
- 2026-11-29: DECIDED (Ali, "A"): M3 canary audience = Edu: Cory - Outbound at 5% of its calls on Engine A, with Synthflow as the automatic fallback; M1 = no call recording, and the AI disclosure in the greeting on every call (as built). Sequencing kept: the canary is switched on only after VS3.8 passes (a full Cory call and one owner-placed inbound call), so no lead hears a path no person has heard first.

- 2026-11-29: DECIDED (Ali, Agent Builder Release 3, all three recommendations): (1) agents created in the console get a fixed read-only safe tool set defined in code (knowledge lookup, open calendar slots, and their own custom tools); each version still chooses which it uses, and AGENT_TOOLS_DISABLED still applies. Coded agents (such as Cory) keep their registry grants unchanged. (2) Custom webhook tools and post-call webhooks may reach ONLY hosts the owner lists in VOICE_WEBHOOK_ALLOWED_HOSTS; anything else is refused; HTTPS only, every request signed, private and internal networks blocked. (3) Browser calls add one frontend dependency, Twilio's @twilio/voice-sdk, admins only, same engines and limits as a phone test call.
- 2026-11-30: DECIDED (Ali): Release 3 shipped without browser calls; AB3.4 follows as its own PR. Claude creates the one TwiML App browser test calls connect through ("Colaberry Voice Studio browser test calls", Voice URL /api/webhook/voice/twilio/browser, Status Callback /api/webhook/voice/twilio/browser-status, both Twilio-signed), with `backend/src/scripts/voice/browserCallApp.ts` (dry by default, idempotent). No number is bought, routed or changed. Its SID goes in VOICE_BROWSER_CALL_APP_SID; unset, browser calls do not exist. Undo: delete the app in Twilio and unset the variable.

## Vendor facts

| Vendor | Fact | URL | Read date |
|---|---|---|---|
| Twilio | ConversationRelay ttsProvider: Google, Amazon, ElevenLabs; ElevenLabs is the default | https://www.twilio.com/docs/voice/twiml/connect/conversationrelay | 2026-11-24 |
| Twilio | ConversationRelay transcriptionProvider: Deepgram (default, nova-3-general) or Google | https://www.twilio.com/docs/voice/twiml/connect/conversationrelay | 2026-11-24 |
| Twilio | ElevenLabs voice string [VoiceID]-[Model]-[Speed]_[Stability]_[Similarity]; models v4 (recommended), v4_turbo, v3, v3_conversational; speed must be 1.0 on v3/v4 | https://www.twilio.com/docs/voice/conversationrelay/voice-configuration | 2026-11-24 |
| Twilio | Stream LLM tokens to Relay as they arrive; elevenlabsTextNormalization off lowers latency; interruptible defaults to any | https://www.twilio.com/docs/voice/conversationrelay/best-practices | 2026-11-24 |
| Twilio | Media Streams audio is audio/x-mulaw 8000 Hz both ways, base64; bidirectional needs Connect Stream, one per call | https://www.twilio.com/docs/voice/media-streams/websocket-messages | 2026-11-24 |
| Twilio | Error 32204: From number is neither a Twilio number on the account nor a verified Outgoing Caller ID | https://www.twilio.com/docs/api/errors/32204 | 2026-11-24 |
| OpenAI | Realtime models gpt-realtime-2.1 and gpt-realtime-2.1-mini; session audio format audio/pcmu supported (rate field to be confirmed against the live API) | https://developers.openai.com/api/docs/guides/realtime-conversations | 2026-11-24 |
| Anthropic | Streaming LLM for Engine A: claude-haiku-5-5 (fastest), claude-sonnet-5-5 (fast) | https://platform.claude.com/docs/en/models/overview | 2026-11-24 |
